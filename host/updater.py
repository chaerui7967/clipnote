"""Host 자동 업데이트: GitHub 저장소에서 새 Host 파일을 받아 바꾼다.

설치 스크립트(install.ps1)와 같은 곳에서 같은 파일을 받는다.
- 받은 파이썬 파일은 문법 검사(compile)를 통과해야 바꾼다. 하나라도 실패하면 아무것도 바꾸지 않는다.
- requirements.txt가 바뀌었으면 uv로 라이브러리를 맞춘다 (uv가 없으면 건너뛰고 알려 준다).
- 바꾼 뒤 Host는 스스로 종료하고, 확장이 다시 연결하면 새 코드로 시작한다.
"""

from __future__ import annotations

import os
import py_compile
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

REPO = "chaerui7967/clipnote"
FILES = ["clipnote_host.py", "whisper_engine.py", "cli_runner.py", "updater.py", "requirements.txt"]
NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def _uv() -> str | None:
    found = shutil.which("uv")
    if found:
        return found
    cand = Path.home() / ".local" / "bin" / ("uv.exe" if sys.platform == "win32" else "uv")
    return str(cand) if cand.exists() else None


def update(app_dir: Path, ref: str = "master") -> dict:
    if not all(c.isalnum() or c in "._-/" for c in ref):
        raise ValueError(f"잘못된 버전 이름: {ref}")
    tmp = Path(tempfile.mkdtemp(prefix="clipnote-update-"))
    try:
        for f in FILES:
            url = f"https://raw.githubusercontent.com/{REPO}/{ref}/host/{f}"
            with urllib.request.urlopen(url, timeout=60) as r:  # noqa: S310 - 고정된 저장소 주소
                (tmp / f).write_bytes(r.read())
            if f.endswith(".py"):
                py_compile.compile(str(tmp / f), doraise=True)

        old_req = (app_dir / "requirements.txt").read_text(encoding="utf-8") if (app_dir / "requirements.txt").exists() else ""
        new_req = (tmp / "requirements.txt").read_text(encoding="utf-8")
        for f in FILES:
            shutil.copyfile(tmp / f, app_dir / f)

        note = ""
        if old_req.strip() != new_req.strip():
            uv = _uv()
            if uv:
                r = subprocess.run([uv, "pip", "install", "--python", sys.executable, "-r", str(app_dir / "requirements.txt")],
                                   capture_output=True, creationflags=NO_WINDOW, timeout=1800)
                note = "라이브러리도 갱신했습니다." if r.returncode == 0 else "라이브러리 갱신 실패: 설치 파일을 다시 실행해 주세요."
            else:
                note = "새 라이브러리가 필요합니다: 설치 파일을 다시 실행해 주세요."
        return {"updated": True, "note": note}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
