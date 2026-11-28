# Clipnote 개인정보처리방침 / Privacy Policy

최종 수정일 / Last updated: 2026-11-28

## 한국어

Clipnote(이하 "확장")는 사용자가 고른 웹페이지 영상 영역을 녹화하고, 음성을 받아 적어 요약 노트를 만드는 크롬 확장 프로그램입니다. 확장 개발자는 **어떤 데이터도 수집하거나 개발자 서버로 보내지 않습니다.** 개발자 서버 자체가 없습니다.

### 1. 처리하는 정보와 저장 위치
| 정보 | 언제 | 저장 위치 |
|---|---|---|
| 녹화 영상, 탭 오디오 | 사용자가 아이콘을 눌러 영역을 고르고 녹화를 시작했을 때만 | 사용자 PC의 브라우저 저장소(OPFS) |
| 받아쓰기 텍스트, 요약 노트, 페이지 제목·주소 | 녹화한 영상에 대해서만 | 사용자 PC의 브라우저 저장소(IndexedDB) |
| 설정, API 키(사용자가 넣은 경우) | 설정을 저장할 때 | 사용자 PC의 `chrome.storage.local` |

녹화는 사용자가 직접 시작할 때만 일어나며, 녹화 중에는 아이콘 배지와 화면 표시로 항상 알립니다. 저장된 모든 데이터는 사이드 패널의 라이브러리에서 하나씩 또는 전체 삭제할 수 있고, 확장을 제거하면 함께 지워집니다.

### 2. 외부로 전송되는 경우 (사용자가 직접 고른 경우만)
기본 설정(브라우저 로컬 받아쓰기)에서는 **녹화 영상, 오디오, 텍스트가 사용자 PC 밖으로 나가지 않습니다.** 아래는 사용자가 설정에서 직접 고른 경우에만 해당합니다.

| 사용자가 고른 기능 | 전송되는 것 | 받는 곳 |
|---|---|---|
| 받아쓰기: 클라우드 API | 녹화한 오디오 | OpenAI (사용자의 API 키로) |
| 요약: 클라우드 API | 받아쓰기 텍스트, 페이지 제목·주소 | Anthropic (사용자의 API 키로) |
| 요약: Claude Code / Antigravity / Gemini / Codex CLI | 받아쓰기 텍스트, 페이지 제목·주소 | 사용자 PC에 설치된 해당 CLI를 거쳐 Anthropic / Google / OpenAI |

이 경우 데이터는 각 회사의 개인정보처리방침에 따라 처리됩니다. 확장 개발자는 이 데이터에 접근할 수 없습니다.

### 3. 그 밖의 네트워크 사용
- 브라우저 로컬 받아쓰기를 처음 쓸 때 공개 음성 인식 모델 파일을 Hugging Face(huggingface.co)에서 내려받습니다. 이때 사용자 데이터는 보내지 않습니다.
- 선택 설치 프로그램 "Clipnote Host"의 설치 파일은 GitHub 저장소에서 설치 스크립트를 내려받습니다.

### 4. 하지 않는 것
- 분석(애널리틱스), 광고, 추적을 하지 않습니다.
- 데이터를 판매하거나 제3자와 공유하지 않습니다 (위 2항에서 사용자가 직접 고른 서비스 제외).
- 사용자가 시작하지 않은 탭을 녹화하거나 페이지 내용을 읽지 않습니다.

### 5. 문의
https://github.com/chaerui7967/clipnote/issues

---

## English

Clipnote is a Chrome extension that records a user-selected video area of a web page, transcribes its audio, and creates summary notes. **The developer collects no data and operates no server.**

1. **Data handled locally**: recordings and tab audio (only when the user starts a recording), transcripts, notes, page title/URL, settings and user-provided API keys. Stored only in the user's browser storage (OPFS, IndexedDB, `chrome.storage.local`). Users can delete any item or everything from the library; uninstalling removes it.
2. **Data sent off-device only when the user chooses it**: with the default (in-browser transcription) nothing leaves the device. If the user selects a cloud engine, audio is sent to OpenAI and/or the transcript to Anthropic using the user's own API key; if the user selects a CLI summary engine, the transcript is passed to the locally installed Claude Code / Antigravity / Gemini / Codex CLI, which sends it to Anthropic / Google / OpenAI. These providers' privacy policies apply.
3. **Other network use**: public speech-recognition model files are downloaded from Hugging Face on first use (no user data is sent). The optional "Clipnote Host" installer downloads its install script from this GitHub repository.
4. No analytics, ads, tracking, or sale/sharing of data.
5. Contact: https://github.com/chaerui7967/clipnote/issues
