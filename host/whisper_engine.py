"""faster-whisper 로 받아쓰기. 그래픽카드(CUDA)가 되면 float16, 안 되면 CPU int8."""

from __future__ import annotations

import base64
import os
import site
import sys
import threading
import time
from pathlib import Path
from typing import Callable

LANG = {"ko": "ko", "en": "en", "ja": "ja"}


def _add_nvidia_dlls() -> None:
    """pip로 받은 CUDA 라이브러리(nvidia-cublas-cu12, nvidia-cudnn-cu12) 경로를 DLL 검색 경로에 넣는다 (Windows)."""
    if sys.platform != "win32":
        return
    for base in [*site.getsitepackages(), site.getusersitepackages()]:
        nv = Path(base) / "nvidia"
        if not nv.is_dir():
            continue
        for bin_dir in nv.glob("*/bin"):
            try:
                os.add_dll_directory(str(bin_dir))
            except OSError:
                pass
            os.environ["PATH"] = f"{bin_dir}{os.pathsep}{os.environ.get('PATH', '')}"


class WhisperEngine:
    def __init__(self, models_dir: Path, on_status: Callable[[str], None]):
        self.models_dir = models_dir
        self.on_status = on_status
        self.model = None
        self.name: str | None = None
        self.device: str | None = None
        self.compute_type: str | None = None
        self._lock = threading.Lock()
        self._import_error: str | None = None
        _add_nvidia_dlls()

    # ---------- 모델 폴더 ----------

    def models_info(self) -> dict:
        """받아 둔 모델 목록과 크기"""
        models = []
        total = 0
        if self.models_dir.is_dir():
            for d in sorted(self.models_dir.iterdir()):
                if not d.is_dir() or not d.name.startswith("models--"):
                    continue
                size = sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
                total += size
                models.append({"name": d.name.split("--")[-1].replace("faster-whisper-", ""), "folder": d.name, "sizeBytes": size})
        return {"dir": str(self.models_dir), "models": models, "totalBytes": total, "loaded": self.name}

    def set_models_dir(self, new_dir: Path) -> None:
        with self._lock:
            self.models_dir = new_dir
            self.model, self.name = None, None  # 다음 사용 때 새 폴더에서 불러온다

    def delete_models(self, folder: str | None) -> None:
        """folder가 없으면 전부 지운다. 모델 폴더 밖은 절대 건드리지 않는다."""
        import shutil

        with self._lock:
            targets = [self.models_dir / folder] if folder else [d for d in self.models_dir.iterdir() if d.is_dir() and d.name.startswith("models--")]
            for t in targets:
                t = t.resolve()
                if t.parent != self.models_dir.resolve() or not t.name.startswith("models--"):
                    raise ValueError(f"모델 폴더가 아닙니다: {t}")
                if self.name and t.name.endswith(self.name):
                    self.model, self.name = None, None
                shutil.rmtree(t, ignore_errors=True)
            locks = self.models_dir / ".locks"
            if not folder and locks.is_dir():
                shutil.rmtree(locks, ignore_errors=True)

    def availability(self) -> dict:
        try:
            import faster_whisper  # noqa: F401

            return {"available": True}
        except Exception as e:  # noqa: BLE001
            return {"available": False, "error": f"faster-whisper가 설치되지 않았습니다: {e}"}

    def gpu_info(self) -> dict:
        try:
            import ctranslate2

            n = ctranslate2.get_cuda_device_count()
            return {"cuda": n > 0, "devices": n}
        except Exception as e:  # noqa: BLE001
            return {"cuda": False, "devices": 0, "error": str(e)}

    def load(self, name: str, device: str = "auto") -> dict:
        with self._lock:
            if self.model is not None and self.name == name:
                return {"device": self.device, "computeType": self.compute_type, "seconds": 0, "cached": True}
            from faster_whisper import WhisperModel
            import numpy as np

            tries: list[tuple[str, str]] = []
            if device in ("auto", "cuda") and self.gpu_info().get("cuda"):
                tries.append(("cuda", "float16"))
            if device in ("auto", "cpu") or not tries:
                tries.append(("cpu", "int8"))

            last: Exception | None = None
            for dev, ct in tries:
                t0 = time.time()
                try:
                    self.on_status(f"Whisper {name} 불러오는 중 ({'그래픽카드' if dev == 'cuda' else 'CPU'}). 처음이면 모델을 내려받습니다…")
                    model = WhisperModel(name, device=dev, compute_type=ct, download_root=str(self.models_dir))
                    # CUDA 라이브러리가 빠졌으면 실제로 돌릴 때 실패하므로 1초짜리 무음으로 확인한다
                    segs, _ = model.transcribe(np.zeros(16000, dtype=np.float32), language="ko", vad_filter=False)
                    list(segs)
                    self.model, self.name, self.device, self.compute_type = model, name, dev, ct
                    secs = round(time.time() - t0, 1)
                    self.on_status(f"Whisper {name} 준비 완료 ({'그래픽카드' if dev == 'cuda' else 'CPU'}, {secs}초)")
                    return {"device": dev, "computeType": ct, "seconds": secs, "cached": False}
                except Exception as e:  # noqa: BLE001
                    last = e
                    self.on_status(f"{dev} 실패, 다음 방법 시도: {e}")
            raise RuntimeError(f"Whisper 모델을 불러오지 못했습니다: {last}")

    def transcribe(self, name: str, pcm16_b64: str, language: str | None) -> list[dict]:
        import numpy as np

        if self.model is None or self.name != name:
            self.load(name)
        audio = np.frombuffer(base64.b64decode(pcm16_b64), dtype=np.int16).astype(np.float32) / 32768.0
        if audio.size == 0 or float(np.sqrt(np.mean(audio**2))) < 0.003:
            return []  # 거의 무음: Whisper가 없는 말을 지어내는 것을 막는다
        with self._lock:
            segments, _info = self.model.transcribe(
                audio,
                language=LANG.get(language or "", None),
                beam_size=5,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            return [{"start": s.start, "end": s.end, "text": s.text} for s in segments]
