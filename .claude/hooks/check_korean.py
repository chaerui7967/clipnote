"""Stop 훅: 마지막 답변이 영어 위주면 멈추지 못하게 하고 한국어로 다시 쓰게 한다.

입력(stdin): {"transcript_path": "...", "stop_hook_active": bool, ...}
출력: 막을 때만 {"decision": "block", "reason": "..."} 를 stdout에 쓴다.
"""
import json
import re
import sys


def last_answer(path: str) -> str:
    entries = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            try:
                entries.append(json.loads(line))
            except ValueError:
                pass
    texts: list[str] = []
    # 마지막 사용자 메시지 이후의 어시스턴트 글만 모은다
    for e in reversed(entries):
        t = e.get("type")
        msg = e.get("message") or {}
        if t == "user":
            content = msg.get("content")
            is_tool_result = isinstance(content, list) and any(isinstance(c, dict) and c.get("type") == "tool_result" for c in content)
            if not is_tool_result:
                break
        if t == "assistant":
            for c in msg.get("content") or []:
                if isinstance(c, dict) and c.get("type") == "text":
                    texts.append(c.get("text", ""))
    return "\n".join(reversed(texts))


def mostly_english(text: str) -> bool:
    # 코드 블록, 인라인 코드, 링크 주소, 경로는 빼고 센다
    t = re.sub(r"```.*?```", " ", text, flags=re.S)
    t = re.sub(r"`[^`]*`", " ", t)
    t = re.sub(r"\]\([^)]*\)", "]", t)
    t = re.sub(r"https?://\S+", " ", t)
    t = re.sub(r"[A-Za-z]:\\\S+|%\w+%\S*|\S*/\S+", " ", t)
    hangul = len(re.findall(r"[가-힣]", t))
    latin_words = len(re.findall(r"\b[A-Za-z]{3,}\b", t))
    if latin_words < 10:
        return False  # 아주 짧은 글이나 영어 단어 몇 개는 괜찮다
    # 한국어 문장이면 영어 단어가 섞여도 한글 글자 수가 훨씬 많다
    return latin_words * 3 > hangul


def main() -> None:
    # Windows 기본 인코딩(cp949) 때문에 훅 메시지가 깨지지 않게 UTF-8로 내보낸다
    sys.stdout.reconfigure(encoding="utf-8")
    data = json.load(sys.stdin)
    if data.get("stop_hook_active"):
        return  # 이미 한 번 막았으면 무한 반복하지 않는다
    path = data.get("transcript_path")
    if not path:
        return
    text = last_answer(path)
    if text and mostly_english(text):
        print(json.dumps({
            "decision": "block",
            "reason": "마지막 답변이 영어로 쓰였습니다. 사용자는 한국어 답변만 원합니다. 같은 내용을 한국어로 다시 써서 답하세요 (짧게).",
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
