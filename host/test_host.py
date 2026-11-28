"""Host를 크롬처럼 띄워서 메시지를 주고받아 보는 시험.

    python host/test_host.py            # hello, CLI 감지, JSON 추출
    python host/test_host.py --claude   # 실제 claude CLI로 짧은 요약 (구독 사용량 조금 씀)
"""
import json
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
from cli_runner import _extract_json  # noqa: E402


def call(p, msg):
    data = json.dumps(msg, ensure_ascii=False).encode("utf-8")
    p.stdin.write(struct.pack("<I", len(data)) + data)
    p.stdin.flush()
    while True:
        n = struct.unpack("<I", p.stdout.read(4))[0]
        res = json.loads(p.stdout.read(n).decode("utf-8"))
        if "event" in res:
            print("  알림:", res["message"])
            continue
        return res


def main():
    assert _extract_json('설명 ```json\n{"a": {"b": "}"}}\n``` 끝') == {"a": {"b": "}"}}
    assert _extract_json("없음") is None
    print("JSON 추출 OK")

    py = sys.argv[sys.argv.index("--python") + 1] if "--python" in sys.argv else sys.executable
    p = subprocess.Popen([py, "-u", str(HERE / "clipnote_host.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    h = call(p, {"id": 1, "type": "hello", "protocol": 1})
    assert h["ok"], h
    print("hello:", {k: h[k] for k in ("hostVersion", "gpu", "whisper", "clis")})

    if "--claude" in sys.argv:
        schema = {"type": "object", "properties": {"title": {"type": "string"}, "summary": {"type": "array", "items": {"type": "string"}}}, "required": ["title", "summary"]}
        r = call(p, {"id": 2, "type": "summarize", "cli": "claude", "prompt": "다음을 요약: 배포는 화요일, 테스트는 철수 담당.", "schema": schema, "timeoutSec": 120})
        assert r["ok"], r
        print("claude 요약:", r["data"], f"({r['seconds']}초)")

    if "--whisper" in sys.argv:
        r = call(p, {"id": 3, "type": "stt.load", "model": "small"})
        print("whisper:", r)

    p.stdin.close()
    p.wait(timeout=10)
    print("정상 종료")


if __name__ == "__main__":
    main()
