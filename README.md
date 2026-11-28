# Clipnote

화면 속 영상 영역을 골라 녹화하고, 음성을 받아 적어 요약 노트로 정리하는 크롬 확장 프로그램입니다.

- 기획서: [doc/기획서.md](doc/기획서.md)
- 설계서: [doc/설계서.md](doc/설계서.md)
- 동작 목업: [doc/mockup/index.html](doc/mockup/index.html)

## 개발 환경

- Node.js 20 이상 (개발 PC: v26)
- Chrome 116 이상

```bash
npm install
npm run dev       # 개발 모드 (크롬이 확장을 띄운 채로 열림, 저장하면 다시 불러옴)
npm run build     # .output/chrome-mv3 에 빌드
npm run compile   # 타입 검사
npm test          # 단위 테스트
```

## 크롬에 직접 불러오기

1. `npm run build`
2. 크롬에서 `chrome://extensions` → 오른쪽 위 **개발자 모드** 켜기
3. **압축해제된 확장 프로그램을 로드합니다** → `.output/chrome-mv3` 폴더 선택
4. 사이드 패널 오른쪽 위 ⚙ 설정에서 OpenAI 키(받아쓰기)와 Anthropic 키(요약)를 넣고 저장
   - 키가 없어도 녹화는 됩니다. 받아쓰기·요약만 건너뜁니다.

## 쓰는 법

1. 영상이 있는 페이지에서 툴바의 Clipnote 아이콘 클릭 (또는 `Alt+Shift+C`) → 사이드 패널이 열리고 바로 영역 선택이 시작됨
2. 영상을 클릭하거나 드래그로 영역 지정 → **녹화 시작** (Enter)
3. 사이드 패널에서 실시간 받아쓰기 확인 → **■ 정지**
4. 정리가 끝나면 요약 / 전체 스크립트 / 영상 탭에서 결과 확인, `.webm` `.srt` `.vtt` `.md`로 내보내기

## 진행 상황

| 기능 | 상태 |
|---|---|
| 영상 요소 자동 감지 · 드래그 선택 · 스크롤 추적 | 완료 |
| 선택 영역만 잘라 녹화 (WebM VP9/Opus), 일시정지 | 완료 |
| 클라우드 STT (OpenAI whisper-1 등), 30초 청크 실시간 받아쓰기 | 완료 |
| Claude API 요약 (강의 노트 / 회의록 / 간단 요약 / 직접 입력) | 완료 |
| 라이브러리 · 검색 · 내보내기 · 요약 다시 만들기 | 완료 |
| 브라우저 로컬 Whisper | 준비 중 (M2) |
| Clipnote Host (GPU Whisper, Claude Code / Gemini / Codex CLI 요약) | 준비 중 (M2) |
| MP4 내보내기 | 준비 중 (P2) |
