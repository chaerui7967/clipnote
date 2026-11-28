"""설치된 claude / gemini / codex CLI 를 찾아 요약을 맡긴다.

안전 규칙
- 받아쓰기 텍스트(프롬프트)는 명령 인자가 아니라 stdin 으로만 넣는다. 인자에는 이 파일에 고정된 값만 들어간다.
- 매번 새 빈 임시 폴더에서 실행하고 끝나면 지운다. CLI가 내 파일을 읽지 못하게 하기 위해서다.
- 도구(파일·셸)를 끄는 옵션, 읽기 전용 옵션을 켠다.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from typing import Callable

NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
GEMINI_INSTRUCTION = "Follow the instructions in the input exactly. Reply with a single JSON object only."
# agy(Antigravity CLI)는 stdin을 읽지 않는다. 짧으면 프롬프트를 인자로, 길면(명령 길이 제한) 작업 폴더의 파일로 넘긴다.
AGY_FILE_INSTRUCTION = "Read input.md in the current directory and do exactly what it says. Reply with only the JSON object it asks for. Do not create or edit files."
AGY_DIRECT_MAX = 20000


def fresh_env() -> dict:
    """크롬이 켜질 때의 PATH 대신, Windows에 저장된 최신 PATH와 흔한 CLI 설치 폴더를 합친 환경을 만든다.
    (크롬을 켠 뒤 npm 등으로 CLI를 설치하면 Host의 PATH에는 없기 때문)"""
    env = dict(os.environ)
    parts: list[str] = []
    if sys.platform == "win32":
        import winreg

        for root, sub in (
            (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (winreg.HKEY_CURRENT_USER, "Environment"),
        ):
            try:
                with winreg.OpenKey(root, sub) as k:
                    val, _ = winreg.QueryValueEx(k, "Path")
                    parts += os.path.expandvars(val).split(os.pathsep)
            except OSError:
                pass
        home = os.path.expanduser("~")
        parts += [
            os.path.join(os.environ.get("APPDATA", ""), "npm"),
            os.path.join(home, ".local", "bin"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "pnpm"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "agy", "bin"),
            os.path.join(home, "scoop", "shims"),
            os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "nodejs"),
        ]
    parts += env.get("PATH", "").split(os.pathsep)
    seen, merged = set(), []
    for d in parts:
        d = d.strip()
        if d and d.lower() not in seen:
            seen.add(d.lower())
            merged.append(d)
    env["PATH"] = os.pathsep.join(merged)
    return env


# 모델 이름은 명령 인자로 들어가므로(.cmd는 cmd.exe를 거침) 안전한 글자만 허용한다
_MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/\[\]-]{0,79}$")


def check_model(model: str | None) -> str | None:
    if not model:
        return None
    model = model.strip()
    if not _MODEL_RE.match(model):
        raise ValueError(f"모델 이름에 쓸 수 없는 글자가 있습니다: {model!r}")
    return model


def _wrap(path: str, args: list[str]) -> list[str] | str:
    """Windows의 npm 설치 CLI는 .cmd 파일이라 cmd.exe로 실행해야 한다. 인자는 모두 고정값이다."""
    if sys.platform == "win32" and path.lower().endswith((".cmd", ".bat")):
        return f'cmd.exe /d /s /c "{subprocess.list2cmdline([path, *args])}"'
    return [path, *args]


def _extract_json(text: str) -> object | None:
    """출력에서 첫 JSON 객체를 꺼낸다 (앞뒤 설명이나 ``` 가 붙어 있어도)."""
    start = text.find("{")
    while start != -1:
        depth, in_str, esc = 0, False, False
        for i in range(start, len(text)):
            ch = text[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            elif ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start : i + 1])
                    except json.JSONDecodeError:
                        break
        start = text.find("{", start + 1)
    return None


def _kill_tree(p: subprocess.Popen) -> None:
    if p.poll() is not None:
        return
    if sys.platform == "win32":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True, creationflags=NO_WINDOW)
    else:
        p.kill()


class CliRunner:
    def __init__(self) -> None:
        self._cache: list[dict] | None = None
        self._env: dict = dict(os.environ)
        self._procs: dict[str, subprocess.Popen] = {}
        self._lock = threading.Lock()

    def detect(self, refresh: bool = False) -> list[dict]:
        if self._cache is not None and not refresh:
            return self._cache
        found = []
        self._env = fresh_env()
        for name in ("claude", "agy", "gemini", "codex"):
            path = shutil.which(name, path=self._env["PATH"])
            if not path:
                continue
            version = ""
            try:
                r = subprocess.run(_wrap(path, ["--version"]), capture_output=True, timeout=60, env=self._env, creationflags=NO_WINDOW)
                version = (r.stdout or r.stderr).decode("utf-8", "replace").strip().splitlines()[0][:80] if (r.stdout or r.stderr) else ""
                if r.returncode != 0:
                    continue
            except Exception:  # noqa: BLE001 - 실행이 안 되면 없는 것으로 본다
                continue
            found.append({"id": name, "path": path, "version": version})
        self._cache = found
        return found

    def _command(self, name: str, path: str, schema: dict | None, out_file: str, model: str | None, prompt: str = "") -> list[str] | str:
        m = ["--model", model] if model else []
        if name == "agy":
            args = ["--output-format", "json", "--sandbox", "--disable-slash-commands", *m]
            # 프롬프트를 인자로 넣는 건 cmd.exe를 거치지 않는 .exe일 때만 (따옴표·특수문자 해석 위험이 없게)
            if path.lower().endswith(".exe") and len(prompt) <= AGY_DIRECT_MAX:
                return [path, *args, "-p", prompt]
            with open(os.path.join(os.path.dirname(out_file), "input.md"), "w", encoding="utf-8") as f:
                f.write(prompt)
            return _wrap(path, [*args, "-p", AGY_FILE_INSTRUCTION])
        if name == "claude":
            args = ["-p", "--output-format", "json", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands", *m]
            if schema:
                args += ["--json-schema", json.dumps(schema, ensure_ascii=False)]
            return _wrap(path, args)
        if name == "gemini":
            return _wrap(path, [*m, "-p", GEMINI_INSTRUCTION])
        if name == "codex":
            return _wrap(path, ["exec", "--skip-git-repo-check", "--sandbox", "read-only", *m, "--output-last-message", out_file, "-"])
        raise ValueError(f"지원하지 않는 CLI: {name}")

    def run(self, name: str, prompt: str, schema: dict | None, timeout: float, job_id: str, on_status: Callable[[str], None], model: str | None = None) -> dict:
        model = check_model(model)
        cli = next((c for c in self.detect() if c["id"] == name), None) or next((c for c in self.detect(refresh=True) if c["id"] == name), None)
        if not cli:
            raise RuntimeError(f"{name} CLI를 이 PC에서 찾을 수 없습니다. 설치 후 확장 설정에서 'CLI 다시 찾기'를 눌러 주세요.")
        work = tempfile.mkdtemp(prefix="clipnote-")
        out_file = os.path.join(work, "last-message.txt")
        t0 = time.time()
        try:
            on_status(f"{name}로 요약 중… (모델: {model or 'CLI 기본값'})")
            p = subprocess.Popen(
                self._command(name, cli["path"], schema, out_file, model, prompt),
                cwd=work,
                env=self._env,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=NO_WINDOW,
            )
            with self._lock:
                self._procs[job_id] = p
            try:
                out, err = p.communicate(b"" if name == "agy" else prompt.encode("utf-8"), timeout=timeout)
            except subprocess.TimeoutExpired:
                _kill_tree(p)
                raise RuntimeError(f"{name} 요약이 {int(timeout)}초 안에 끝나지 않아 중단했습니다.")
            stdout = out.decode("utf-8", "replace")
            stderr = err.decode("utf-8", "replace")
            if p.returncode != 0:
                hint = " 터미널에서 한 번 실행해 로그인 상태를 확인해 주세요." if "login" in (stdout + stderr).lower() or "auth" in (stdout + stderr).lower() else ""
                raise RuntimeError(f"{name} 실행 실패 (코드 {p.returncode}).{hint} {(stderr or stdout).strip()[-400:]}")

            secs = round(time.time() - t0, 1)
            if name == "claude":
                res = json.loads(stdout)
                if res.get("is_error"):
                    raise RuntimeError(f"claude 오류: {res.get('result') or res.get('subtype')}")
                data = res.get("structured_output")
                if data is None:
                    data = _extract_json(str(res.get("result", "")))
                # Claude Code는 내부 잡일에 작은 모델도 쓰므로, 출력을 가장 많이 만든 모델을 요약 모델로 본다
                usage = res.get("modelUsage") or {}
                used = max(usage, key=lambda k: (usage[k] or {}).get("outputTokens", 0), default=None) or model
                return {"data": data, "raw": None if data is not None else res.get("result"), "seconds": secs, "model": used}
            text = stdout
            if name == "agy":
                res = json.loads(stdout)
                if res.get("status") != "SUCCESS":
                    raise RuntimeError(f"agy 오류: {res.get('status')} {str(res.get('response', ''))[-300:]}")
                text = str(res.get("response", ""))
            if name == "codex" and os.path.exists(out_file):
                with open(out_file, encoding="utf-8", errors="replace") as f:
                    text = f.read()
            data = _extract_json(text)
            return {"data": data, "raw": None if data is not None else text[-20000:], "seconds": secs, "model": model}
        finally:
            with self._lock:
                self._procs.pop(job_id, None)
            shutil.rmtree(work, ignore_errors=True)

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            p = self._procs.get(job_id)
        if p:
            _kill_tree(p)
            return True
        return False

    def cancel_all(self) -> None:
        with self._lock:
            procs = list(self._procs.values())
        for p in procs:
            _kill_tree(p)
