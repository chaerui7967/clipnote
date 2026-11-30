import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@/ui/base.css';
import { Logo } from '@/ui/Logo';
import './welcome.css';

const img = (name: string) => chrome.runtime.getURL(`/guide/${name}`);
const openOptions = () => chrome.runtime.openOptionsPage();

function Welcome() {
  const firstRun = new URLSearchParams(location.search).has('installed');
  // 설정 화면의 '도움말' 링크(#setup-cli 등)로 열렸을 때, 그린 뒤 그 위치로 이동
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
  }, []);
  return (
    <div className="page">
      <header className="hero">
        <Logo size={44} />
        <div>
          <h1>{firstRun ? 'Clipnote를 설치해 주셔서 고맙습니다' : 'Clipnote 사용법'}</h1>
          <p>웹페이지 속 영상에서 필요한 부분만 녹화하고, 말을 받아 적어 요약 노트로 정리합니다.</p>
        </div>
      </header>

      {firstRun && (
        <div className="tip">
          <b>먼저 해 두면 좋은 것:</b> 크롬 오른쪽 위 퍼즐 모양(🧩) 아이콘 → Clipnote 옆 <b>📌 고정</b>. 툴바에 아이콘이 보여야 바로 쓸 수 있습니다.
        </div>
      )}

      <nav className="toc">
        <a href="#quick">빠른 시작</a>
        <a href="#result">결과 보기·내보내기</a>
        <a href="#setup">설정 안내</a>
        <a href="#faq">자주 묻는 질문</a>
      </nav>

      <section id="quick">
        <h2>1. 빠른 시작 (1분)</h2>
        <div className="step">
          <div className="txt">
            <h3><span className="n">1</span> 아이콘 누르기</h3>
            <p>영상이 있는 페이지(온라인 강의, 웨비나 등)에서 툴바의 Clipnote 아이콘을 누릅니다. 단축키는 <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>입니다.</p>
            <p>오른쪽에 사이드 패널이 열리고, 페이지가 어두워지며 영역 선택이 시작됩니다.</p>
          </div>
        </div>
        <div className="step">
          <img src={img('1-select.jpg')} alt="영상 영역을 고르는 화면" />
          <div className="txt">
            <h3><span className="n">2</span> 녹화할 영역 고르기</h3>
            <ul>
              <li><b>영상 클릭:</b> 영상 위에 마우스를 올리면 파란 테두리가 생깁니다. 클릭하면 그 영상이 선택됩니다.</li>
              <li><b>드래그:</b> 영상이 잘 안 잡히면 원하는 부분을 드래그해서 직접 그립니다.</li>
              <li>아래에 나오는 바에서 <b>녹화 시작</b>을 누르거나 <kbd>Enter</kbd>.</li>
              <li>취소는 <kbd>Esc</kbd> 또는 위쪽의 <b>취소</b> 버튼.</li>
            </ul>
          </div>
        </div>
        <div className="step">
          <img src={img('2-recording.jpg')} alt="녹화 중 화면" />
          <div className="txt">
            <h3><span className="n">3</span> 녹화하고 정지하기</h3>
            <ul>
              <li>영역 둘레에 빨간 점선과 타이머가 생깁니다. 이 표시는 영상에 찍히지 않습니다.</li>
              <li>사이드 패널에 받아쓰기가 약 30초마다 붙습니다.</li>
              <li><b>영상은 재생 상태로</b> 두세요. 소리가 있어야 받아 적습니다.</li>
              <li>녹화 중에는 페이지 스크롤이 잠겨, 실수로 스크롤해도 영상이 계속 녹화됩니다.</li>
              <li>끝나면 <b>■ 정지</b>. 영상 정리 → 받아쓰기 마무리 → 요약 순서로 처리됩니다.</li>
            </ul>
          </div>
        </div>
      </section>

      <section id="result">
        <h2>2. 결과 보기·내보내기</h2>
        <div className="step">
          <img src={img('3-note.jpg')} alt="요약 노트 화면" />
          <div className="txt">
            <ul>
              <li><b>요약</b> 탭: 한눈에 보기, 챕터, 핵심 용어, 할 일.</li>
              <li><b>전체 스크립트</b> 탭: 받아 적은 전체 내용. 시각(예: 12:40)을 누르면 녹화 영상의 그 장면으로 갑니다.</li>
              <li><b>영상</b> 탭: 녹화한 영상 재생.</li>
              <li>아래 버튼으로 <b>영상(.webm), 자막(.srt/.vtt), 노트(.md)</b>를 저장하거나 요약을 복사합니다.</li>
              <li>지난 녹화는 사이드 패널의 <b>라이브러리</b>에서 찾고, 검색하고, ✕로 지웁니다.</li>
              <li>저장 위치는 <button className="btn link" onClick={openOptions}>설정</button> → 저장 위치에서 바꿉니다 (다운로드 하위 폴더 / 매번 묻기 / 원하는 폴더).</li>
            </ul>
          </div>
        </div>
      </section>

      <section id="setup">
        <h2>3. 설정 안내</h2>
        <p>
          <button className="btn link" onClick={openOptions}>설정 화면</button>은 사이드 패널의 ⚙ 버튼으로 엽니다. 위에서 아래 순서대로 보면 됩니다.
          <b>아무것도 안 바꿔도 녹화와 무료 받아쓰기는 됩니다.</b> 요약을 쓰려면 ③이나 ④가 필요합니다.
        </p>
        <img className="wide-img" src={img('4-settings.jpg')} alt="설정 화면" />

        <h3 id="setup-host"><span className="n">①</span> Clipnote Host 등록 (선택, Windows)</h3>
        <p>설정 맨 위 칸입니다. Host는 크롬 밖에서 그래픽카드 받아쓰기와 CLI 요약을 대신 해 주는 작은 프로그램입니다. <b>PC마다 한 번만</b> 설치합니다.</p>
        <ol>
          <li><b>⬇ Host 설치 파일 받기</b>를 누릅니다.</li>
          <li>다운로드 폴더의 <b>Clipnote-Host-설치.bat</b>을 더블클릭합니다. 크롬이 경고하면 <b>유지</b>, Windows가 막으면 <b>추가 정보 → 실행</b>.</li>
          <li>검은 창에서 설치가 진행됩니다(처음엔 몇 분). "설치 완료"가 나오면 아무 키나 눌러 닫습니다.</li>
          <li>설정으로 돌아와 <b>다시 연결</b>을 누릅니다. 초록불과 "연결됨"이 보이면 끝입니다.</li>
        </ol>
        <p className="muted">파일이 싫으면 <b>"파일 받기 대신 명령으로 설치"</b>를 펼쳐 명령을 복사해 PowerShell에 붙여 넣어도 됩니다. Python이 없어도 되고 관리자 권한도 필요 없습니다. Host 업데이트는 자동입니다.</p>

        <h3 id="setup-stt"><span className="n">②</span> 받아쓰기 카드 고르기</h3>
        <table>
          <thead><tr><th>카드</th><th>어디서 처리</th><th>모델 저장</th><th>이럴 때 추천</th></tr></thead>
          <tbody>
            <tr>
              <td><b>브라우저 로컬 Whisper</b><br /><span className="badge ok">기본 · 무료</span></td>
              <td>내 PC, 크롬 안</td>
              <td>처음 한 번 받아 <b>크롬 내부 저장소</b>에 둠. 위치는 못 고르고, 확장을 지우면 같이 지워짐</td>
              <td>설치 없이 바로 쓰고 싶을 때. 디스크 여유가 적으면 작은 모델(base 약 150MB, small 약 500MB)</td>
            </tr>
            <tr>
              <td><b>로컬 Host Whisper</b><br /><span className="badge ok">무료 · 가장 빠름</span></td>
              <td>내 PC, 크롬 밖 (Host)</td>
              <td>처음 한 번 받아 <b>내가 고른 폴더</b>에 둠 (예: D 드라이브). 설정에서 보기·삭제·위치 변경</td>
              <td>그래픽카드(NVIDIA)가 있을 때, 긴 강의를 자주 녹화할 때. large-v3-turbo(약 1.6GB) 추천</td>
            </tr>
            <tr>
              <td><b>클라우드 API</b><br /><span className="badge err">유료</span></td>
              <td>OpenAI 서버</td>
              <td>저장 없음</td>
              <td>PC가 느리고 API 키가 있을 때. 소리가 외부로 전송됨</td>
            </tr>
          </tbody>
        </table>
        <p className="muted">모델은 카드 아래 <b>⬇ 지금 받기</b>로 미리 받아 두면 첫 녹화 때 기다리지 않습니다. 언어는 보통 <b>한국어</b>로 두세요.</p>

        <h3 id="setup-summary"><span className="n">③</span> 요약 카드 고르기</h3>
        <table>
          <thead><tr><th>카드</th><th>필요한 것</th><th>비용</th></tr></thead>
          <tbody>
            <tr><td><b>클라우드 API (Claude)</b></td><td>Anthropic API 키 (설정에 입력)</td><td>쓴 만큼 과금</td></tr>
            <tr><td><b>Claude Code CLI</b></td><td>Host + Claude Code 설치·로그인</td><td>Claude 구독(Pro/Max)에 포함</td></tr>
            <tr><td><b>Antigravity CLI (agy)</b></td><td>Host + agy 설치·구글 로그인</td><td>구글 계정 (AI 구독이면 더 넉넉)</td></tr>
            <tr><td><b>Codex CLI</b></td><td>Host + Codex 설치·로그인</td><td>ChatGPT 구독(Plus 등)에 포함</td></tr>
          </tbody>
        </table>
        <ul>
          <li>CLI 카드는 Host가 그 CLI를 이 PC에서 찾았을 때만 켜집니다. 회색이면 아래 ④를 먼저 하세요.</li>
          <li><b>모델</b> 칸을 비우면 CLI 기본 모델을 씁니다. 빠르게 하려면 Claude는 <code>sonnet</code>, agy는 <code>gemini-3.8-flash-medium</code>처럼 적으면 됩니다.</li>
          <li><b>템플릿</b>: 강의 노트 / 회의록 / 간단 요약 / 직접 입력 중 고릅니다.</li>
        </ul>

        <h3 id="setup-cli"><span className="n">④</span> CLI 로그인 (처음 한 번)</h3>
        <p>
          CLI는 <b>내 계정으로 로그인</b>되어 있어야 요약을 할 수 있습니다. 시작 메뉴에서 <b>"터미널"</b>(또는 PowerShell)을 검색해 열고 아래처럼 합니다.
          예전 명령 프롬프트(cmd)는 화면이 멈출 수 있어서 터미널을 추천합니다.
        </p>
        <div className="cli-grid">
          <div className="cli">
            <b>Claude Code</b>
            <ol>
              <li><code>claude</code> 입력 → Enter</li>
              <li>로그인 방법에서 <b>Claude 계정</b> 선택 → 브라우저에서 로그인</li>
              <li>대화 화면이 나오면 <code>/exit</code>로 닫기</li>
            </ol>
          </div>
          <div className="cli">
            <b>Antigravity (agy)</b>
            <ol>
              <li><code>agy</code> 입력 → Enter</li>
              <li>브라우저에서 <b>구글 계정</b>으로 로그인</li>
              <li>위쪽에 내 이메일이 보이면 완료, <kbd>Ctrl</kbd>+<kbd>C</kbd>로 닫기</li>
            </ol>
          </div>
          <div className="cli">
            <b>Codex</b>
            <ol>
              <li><code>codex login</code> 입력 → Enter</li>
              <li>브라우저에서 <b>ChatGPT 계정</b>으로 로그인</li>
              <li><code>codex login status</code>로 "Logged in" 확인</li>
            </ol>
          </div>
        </div>
        <p>로그인한 뒤 설정의 Host 칸에서 <b>CLI 다시 찾기</b>를 누르면 카드가 켜집니다. CLI 자체가 없으면 각 서비스 안내에 따라 먼저 설치하세요.</p>

        <h3 id="setup-save"><span className="n">⑤</span> 저장 위치 (설정 맨 아래)</h3>
        <p>결과 화면에서 영상·자막·노트를 내보낼 때 저장할 곳입니다.</p>
        <ul>
          <li><b>다운로드 폴더 안</b> (기본): <code>다운로드\Clipnote</code>에 저장. 하위 폴더 이름을 바꾸거나 <code>강의/미술사</code>처럼 여러 단계로 써도 됩니다.</li>
          <li><b>저장할 때마다 위치 묻기</b>: 파일마다 저장 창이 뜹니다.</li>
          <li><b>내가 고른 폴더에 바로 저장</b>: <b>폴더 선택…</b>으로 한 번 고르면 그 폴더에 바로 저장됩니다. 크롬을 다시 켜면 처음 저장할 때 한 번 더 허용을 물을 수 있습니다.</li>
        </ul>
        <p className="muted">설정을 바꾼 뒤에는 화면 아래 <b>저장</b>을 꼭 누르세요.</p>
      </section>

      <section id="faq">
        <h2>4. 자주 묻는 질문</h2>
        <details><summary>녹화한 영상이 검은 화면이에요</summary><p>넷플릭스처럼 저작권 보호(DRM)가 걸린 영상은 크롬 정책상 검게 녹화됩니다. 확장으로 바꿀 수 없습니다.</p></details>
        <details><summary>아이콘을 눌러도 아무 일이 없어요</summary><p>크롬 내부 페이지(chrome://), 새 탭, 웹 스토어 페이지에서는 녹화할 수 없습니다. 영상이 있는 일반 웹페이지에서 눌러 주세요. 사이드 패널 아래 <b>진단 로그</b>에 이유가 남습니다.</p></details>
        <details><summary>받아쓰기가 안 나와요</summary><p>첫 문장은 녹화 시작 후 약 30초 뒤에 나옵니다. 처음 쓰는 경우 모델을 받는 중일 수 있습니다(사이드 패널에 진행 막대). 영상이 재생 중이고 소리가 나는지도 확인해 주세요.</p></details>
        <details><summary>요약이 안 만들어져요</summary><p>요약 엔진이 설정되지 않은 경우입니다. 위 3번 설정 안내(③·④)를 보고 API 키나 CLI를 설정한 뒤, 녹화 결과 화면에서 <b>↻ 요약 다시 만들기</b>를 누르세요.</p></details>
        <details><summary>영상이 잘 선택되지 않아요</summary><p>영상이 다른 틀(iframe) 안에 있는 사이트가 있습니다. 영상 부분을 드래그해서 직접 그리면 됩니다. 그린 영역도 페이지와 함께 따라갑니다.</p></details>
        <details><summary>녹화 중 확장을 새로고침했어요</summary><p>녹화가 끊기고 라이브러리에 '오류'로 남습니다. 끊기기 전까지 녹화된 부분은 볼 수 있습니다. 녹화는 정지한 뒤에 새로고침해 주세요.</p></details>
        <details><summary>내 영상과 내용은 어디로 가나요?</summary><p>녹화, 받아쓰기, 노트는 모두 이 PC의 브라우저 저장소에만 저장됩니다. 개발자 서버는 없습니다. 클라우드나 CLI 엔진을 직접 고른 경우에만 해당 서비스로 오디오나 텍스트가 전송됩니다. 설정 화면 아래에 지금 무엇이 밖으로 나가는지 표시됩니다.</p></details>
        <details><summary>저작권은 괜찮나요?</summary><p>녹화한 콘텐츠의 이용 책임은 사용자에게 있습니다. 개인 학습 용도로 쓰고, 강의·영상 제공처의 이용 약관을 지켜 주세요.</p></details>
      </section>

      <footer>
        더 궁금한 점이나 오류는 <a href="https://github.com/chaerui7967/clipnote/issues" target="_blank" rel="noreferrer">GitHub Issues</a>에 남겨 주세요.
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Welcome />);
