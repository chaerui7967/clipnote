# Clipnote

화면 속 영상 영역을 골라 녹화하고, 음성을 받아 적어 요약 노트로 정리하는 크롬 확장 프로그램입니다.

- **사용법: [GUIDE.md](GUIDE.md)**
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
| 받아쓰기: 브라우저 로컬 Whisper (무료, 기본값) | 완료 |
| 받아쓰기: 로컬 Host Whisper (무료, 그래픽카드) | 완료 |
| 받아쓰기: 클라우드 STT (OpenAI, 유료) | 완료 |
| 요약: Claude Code / Antigravity(agy) / Codex CLI (Host, API 키 불필요) | 완료 (Claude Code·agy 확인, Codex는 로그인 전이라 미확인) |
| 요약: Claude API (유료) | 완료 |
| 라이브러리 · 검색 · 내보내기 · 요약 다시 만들기 | 완료 |
| MP4 내보내기 | 준비 중 (P2) |

## Clipnote Host (선택)

크롬 밖에서 그래픽카드 받아쓰기(faster-whisper)와 CLI 요약을 대신 실행하는 작은 Python 프로그램입니다.

일반 사용자: 확장 설정의 Host 칸에서 **Host 설치 파일 받기** → 받은 `Clipnote-Host-설치.bat` 더블클릭 (Python 없어도 됨, NVIDIA 그래픽카드 자동 감지).

```powershell
# 개발자: 프로젝트 폴더에서 직접 (확장 ID는 확장 설정 화면 맨 위 Host 칸에 나옵니다)
powershell -ExecutionPolicy Bypass -File host\install.ps1 -ExtensionId <확장 ID>
# 제거
powershell -ExecutionPolicy Bypass -File host\uninstall.ps1
```

- 설치 위치: `%LOCALAPPDATA%\Clipnote\host` (가상환경, 모델, 로그 `host.log`)
- 시험: `python host/test_host.py` (연결·CLI 감지), `--claude` (실제 요약 1회)

## 웹 스토어 배포

- 업로드 zip: `npm run release` → `dist/clipnote-<버전>-chrome.zip`
- 등록 문구·권한 근거: [STORE_LISTING.md](STORE_LISTING.md), 개인정보처리방침: [PRIVACY.md](PRIVACY.md)
- 스크린샷·타일: `dist/store/` (아이콘 다시 만들기: `python scripts/make_icons.py --preview`)
