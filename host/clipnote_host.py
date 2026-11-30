"""Clipnote Host: 크롬 확장과 Native Messaging으로 대화하며 로컬 Whisper와 CLI 요약을 대신 실행한다.

통신 규약 (크롬 Native Messaging): 4바이트 길이(리틀 엔디언) + UTF-8 JSON 을 stdin/stdout으로 주고받는다.
- 요청:   {"id": 1, "type": "...", ...}
- 응답:   {"id": 1, "ok": true, ...} 또는 {"id": 1, "ok": false, "error": "..."}
- 알림:   {"event": "status", "message": "..."}  (id 없음)

stdout은 통신 전용이다. 다른 출력이 섞이면 연결이 깨지므로 print는 stderr로 돌린다.
"""

from __future__ import annotations

import json
import logging
import os
import struct
import sys
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Windows에서 심볼릭 링크 경고·토큰 경고를 끈다 (기능에는 영향 없음)
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")

HOST_VERSION = "0.2.0"  # Host 코드를 바꾸면 올리고, 확장의 MIN_HOST_VERSION도 맞춘다
PROTOCOL = 1
MAX_OUT = 1024 * 1024  # 크롬 제한: 호스트 → 확장 한 메시지 1MB

DATA_DIR = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Clipnote" / "host"
DATA_DIR.mkdir(parents=True, exist_ok=True)
logging.basicConfig(
    filename=DATA_DIR / "host.log",
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
    encoding="utf-8",
)
log = logging.getLogger("clipnote")

# ---------- 입출력 ----------

if sys.platform == "win32":
    import msvcrt

    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)

_IN = sys.stdin.buffer
_OUT = sys.stdout.buffer
sys.stdout = sys.stderr  # 라이브러리가 print해도 통신에 섞이지 않게
_write_lock = threading.Lock()


def read_message() -> dict | None:
    head = _IN.read(4)
    if len(head) < 4:
        return None
    (n,) = struct.unpack("<I", head)
    body = b""
    while len(body) < n:
        chunk = _IN.read(n - len(body))
        if not chunk:
            return None
        body += chunk
    return json.loads(body.decode("utf-8"))


def send(obj: dict) -> None:
    data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    if len(data) > MAX_OUT:
        rid = obj.get("id")
        data = json.dumps({"id": rid, "ok": False, "error": "결과가 1MB를 넘어 보낼 수 없습니다."}, ensure_ascii=False).encode("utf-8")
    with _write_lock:
        _OUT.write(struct.pack("<I", len(data)) + data)
        _OUT.flush()


def status(message: str) -> None:
    log.info(message)
    send({"event": "status", "message": message})


# ---------- 처리 ----------

from cli_runner import CliRunner  # noqa: E402
from whisper_engine import WhisperEngine  # noqa: E402

CONFIG_FILE = DATA_DIR / "config.json"
DEFAULT_MODELS_DIR = DATA_DIR / "models"


def load_config() -> dict:
    try:
        return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_config(cfg: dict) -> None:
    CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def validate_dir(raw: str) -> Path:
    """사용자가 고른 모델 폴더: 절대 경로여야 하고, 만들고 쓸 수 있어야 한다"""
    p = Path(raw.strip().strip('"')).expanduser()
    if not p.is_absolute():
        raise ValueError(r"전체 경로를 넣어 주세요. 예: D:\AI\clipnote-models")
    p.mkdir(parents=True, exist_ok=True)
    probe = p / ".clipnote-write-test"
    probe.write_text("ok", encoding="utf-8")
    probe.unlink()
    return p


def pick_folder(initial: str) -> str | None:
    """Windows 폴더 선택 창을 띄운다. 취소하면 None"""
    import tkinter
    from tkinter import filedialog

    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)  # 크롬 뒤에 숨지 않게
    try:
        chosen = filedialog.askdirectory(parent=root, initialdir=initial if Path(initial).is_dir() else None, title="Clipnote 모델 저장 폴더 선택", mustexist=False)
    finally:
        root.destroy()
    return str(Path(chosen)) if chosen else None


_cfg = load_config()
whisper = WhisperEngine(models_dir=Path(_cfg.get("modelsDir") or DEFAULT_MODELS_DIR), on_status=status)
cli = CliRunner()
stt_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="stt")  # 그래픽카드는 한 번에 하나
job_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="job")


def hello() -> dict:
    return {
        "hostVersion": HOST_VERSION,
        "protocol": PROTOCOL,
        "gpu": whisper.gpu_info(),
        "whisper": whisper.availability(),
        "clis": cli.detect(),
    }


def handle(msg: dict) -> dict:
    t = msg.get("type")
    if t == "hello":
        return hello()
    if t == "detect":
        return {"clis": cli.detect(refresh=True)}
    if t == "stt.load":
        return whisper.load(msg.get("model", "large-v3-turbo"), msg.get("device", "auto"))
    if t == "stt.transcribe":
        return {"segments": whisper.transcribe(msg["model"], msg["pcm16"], msg.get("language"))}
    if t == "summarize":
        return cli.run(
            msg["cli"],
            msg["prompt"],
            schema=msg.get("schema"),
            timeout=float(msg.get("timeoutSec", 300)),
            job_id=str(msg["id"]),
            on_status=status,
            model=msg.get("model"),
        )
    if t == "models.info":
        return whisper.models_info()
    if t == "models.setDir":
        raw = msg.get("dir") or ""
        new_dir = validate_dir(raw) if raw else DEFAULT_MODELS_DIR
        new_dir.mkdir(parents=True, exist_ok=True)
        whisper.set_models_dir(new_dir)
        cfg = load_config()
        cfg["modelsDir"] = str(new_dir) if raw else None
        save_config(cfg)
        status(f"모델 폴더를 바꿨습니다: {new_dir}")
        return whisper.models_info()
    if t == "models.pickDir":
        return {"dir": pick_folder(msg.get("initial") or str(whisper.models_dir))}
    if t == "models.delete":
        whisper.delete_models(msg.get("folder"))
        return whisper.models_info()
    if t == "update":
        import updater

        result = updater.update(Path(__file__).resolve().parent, msg.get("ref") or "master")
        status("Host를 업데이트했습니다. 다시 연결하면 새 버전으로 시작합니다.")
        # 응답을 보낸 뒤 스스로 끝낸다. 확장이 다시 연결하면 새 코드로 뜬다.
        threading.Timer(1.0, lambda: os._exit(0)).start()
        return result
    if t == "cancel":
        return {"cancelled": cli.cancel(str(msg.get("target")))}
    raise ValueError(f"알 수 없는 요청: {t}")


def dispatch(msg: dict) -> None:
    rid = msg.get("id")
    try:
        result = handle(msg)
        send({"id": rid, "ok": True, **result})
    except Exception as e:  # noqa: BLE001 - 모든 오류를 확장에 돌려준다
        log.error("요청 실패 %s: %s\n%s", msg.get("type"), e, traceback.format_exc())
        send({"id": rid, "ok": False, "error": str(e) or e.__class__.__name__})


def main() -> None:
    log.info("시작 v%s (python %s)", HOST_VERSION, sys.version.split()[0])
    while True:
        try:
            msg = read_message()
        except Exception as e:  # noqa: BLE001
            log.error("메시지 읽기 실패: %s", e)
            break
        if msg is None:
            break  # 크롬이 연결을 닫음
        t = msg.get("type", "")
        if t in ("hello", "detect", "cancel", "models.info"):
            dispatch(msg)
        elif t.startswith("stt."):
            stt_pool.submit(dispatch, msg)
        else:
            job_pool.submit(dispatch, msg)
    log.info("종료")
    cli.cancel_all()
    os._exit(0)


if __name__ == "__main__":
    main()
