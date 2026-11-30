import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { compareVersion, HOST_NOT_INSTALLED, HOST_NOT_REGISTERED, hostCall, type HostHello, type HostModelsInfo, MIN_HOST_VERSION } from '@/core/host';
import { downloadBat, hostInstallCommand, hostInstallerBat, hostUninstallerBat } from '@/core/host-installer';
import { clearSaveFolder, getSaveFolder, pickSaveFolder } from '@/core/save';
import { WhisperClient } from '@/core/stt/browser-whisper';
import {
  type ApiKeys,
  BROWSER_MODELS,
  type BrowserWhisperModel,
  DEFAULT_SETTINGS,
  HOST_MODELS,
  type HostWhisperModel,
  loadKeys,
  loadSettings,
  ORIGINS,
  saveKeys,
  saveSettings,
  type Settings,
} from '@/core/settings';
import '@/ui/base.css';
import { useBroadcast } from '@/ui/hooks';
import { Logo } from '@/ui/Logo';
import './options.css';

interface EngineCard<T extends string> {
  id: T;
  name: string;
  where: string;
  desc: string;
  tags: [string, ('good' | 'warn')?][];
  ready: boolean;
}

const STT_CARDS: EngineCard<Settings['stt']['engine']>[] = [
  { id: 'cloud', name: '클라우드 API', where: '회사 서버에서 처리', desc: '소리를 OpenAI 서버로 보내고 받아 적은 결과를 돌려받습니다.', tags: [['API 키 필요'], ['쓴 만큼 과금'], ['빠르고 정확', 'good'], ['소리가 외부로 나감', 'warn']], ready: true },
  { id: 'browser', name: '브라우저 로컬 Whisper', where: '내 PC · 크롬 안', desc: '무료 음성 인식 모델 Whisper를 확장 안에서 직접 돌립니다.', tags: [['무료', 'good'], ['설치 없음', 'good'], ['소리가 밖으로 안 나감', 'good'], ['처음에 모델 다운로드']], ready: true },
  { id: 'host', name: '로컬 Host Whisper', where: '내 PC · 크롬 밖', desc: '같은 Whisper를 Clipnote Host가 그래픽카드로 돌립니다. 가장 빠르고 정확합니다.', tags: [['무료', 'good'], ['가장 빠름', 'good'], ['Host 설치 필요']], ready: false },
];

type SumId = 'cloud' | 'claude' | 'agy' | 'codex';
const CLI_COMPANY = { claude: 'Anthropic', agy: 'Google', codex: 'OpenAI' } as const;
/** 입력칸 제안 목록 (예시). Claude Code는 opus/sonnet/haiku 같은 별칭도 받는다 */
const CLI_MODEL_SUGGEST = {
  claude: ['opus', 'sonnet', 'haiku', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  agy: ['gemini-3.8-flash-medium', 'gemini-4-neon-medium', 'gemini-4-carbon-medium', 'gemini-4-argon-medium'],
  codex: [] as string[],
} as const;
const CLI_MODEL_HINT = {
  claude: '예: sonnet (빠름), opus (꼼꼼함)',
  agy: '예: gemini-3.8-flash-medium (빠름) · 목록: 터미널에서 agy models',
  codex: '터미널에서 codex 실행 후 /model 로 이름 확인',
} as const;
const SUM_CARDS: EngineCard<SumId>[] = [
  { id: 'cloud', name: '클라우드 API (Claude)', where: '회사 서버', desc: 'Claude API를 내 API 키로 직접 호출합니다.', tags: [['API 키 필요'], ['쓴 만큼 과금']], ready: true },
  { id: 'claude', name: 'Claude Code CLI', where: '내 PC에서 실행 → Anthropic', desc: '설치된 claude 명령으로 요약합니다. 내 구독을 씁니다.', tags: [['API 키 불필요', 'good'], ['Host 필요']], ready: false },
  { id: 'agy', name: 'Antigravity CLI (agy)', where: '내 PC에서 실행 → Google', desc: '설치된 agy 명령으로 요약합니다. 구글 계정·AI 구독을 씁니다.', tags: [['API 키 불필요', 'good'], ['Host 필요']], ready: false },
  { id: 'codex', name: 'Codex CLI', where: '내 PC에서 실행 → OpenAI', desc: '설치된 codex 명령으로 요약합니다.', tags: [['API 키 불필요', 'good'], ['Host 필요']], ready: false },
];

function Cards<T extends string>({ cards, value, onPick }: { cards: EngineCard<T>[]; value: T; onPick: (id: T) => void }) {
  return (
    <div className="opts">
      {cards.map((c) => (
        <button key={c.id} className={`opt${c.id === value ? ' on' : ''}`} disabled={!c.ready} onClick={() => onPick(c.id)}>
          <b>{c.name}</b>
          <span className="where">{c.where}</span>
          <small>{c.desc}</small>
          <span className="tags">{c.tags.map(([t, k]) => <span key={t} className={k ?? ''}>{t}</span>)}</span>
        </button>
      ))}
    </div>
  );
}

/** 설정 안내의 해당 부분을 새 탭으로 연다 */
function HelpLink({ to }: { to: string }) {
  return (
    <a className="help-link" href={chrome.runtime.getURL(`/welcome.html#${to}`)} target="_blank" rel="noreferrer" title="이 설정 도움말">
      ? 도움말
    </a>
  );
}

type HostState = { status: 'checking' } | { status: 'ok'; hello: HostHello } | { status: 'none'; error: string };

/** Host 연결 상태와 설치 안내 */
function HostCard({ host, onRecheck }: { host: HostState; onRecheck: (reconnect: boolean) => void }) {
  const [detecting, setDetecting] = useState(false);
  const cmd = `powershell -ExecutionPolicy Bypass -File host\\install.ps1 -ExtensionId ${chrome.runtime.id}`;
  const hello = host.status === 'ok' ? host.hello : null;
  const [got, setGot] = useState(false);
  const getInstaller = async () => {
    await downloadBat(hostInstallerBat(chrome.runtime.id), 'Clipnote-Host-설치.bat');
    setGot(true);
  };
  return (
    <section className="hostcard">
      <div className="hc-head">
        <span className={`led ${hello ? 'on' : ''}`} />
        <b>Clipnote Host</b> <HelpLink to="setup-host" />
        <span className="muted small">
          {host.status === 'checking' && '확인 중…'}
          {hello &&
            `연결됨 · v${hello.hostVersion} · ${hello.gpu.cuda ? '그래픽카드(CUDA) 사용 가능' : '그래픽카드 없음 (CPU)'} · ` +
              `Whisper ${hello.whisper.available ? '설치됨' : '미설치'} · CLI: ${hello.clis.map((c) => c.id).join(', ') || '없음'}`}
          {host.status === 'none' && '연결 안 됨'}
        </span>
        <span className="grow" />
        {hello && (
          <button
            className="btn sm"
            disabled={detecting}
            onClick={async () => {
              setDetecting(true);
              await hostCall({ type: 'detect' }, 30_000).catch(() => {});
              setDetecting(false);
              onRecheck(false);
            }}
          >
            {detecting ? '찾는 중…' : 'CLI 다시 찾기'}
          </button>
        )}
        <button className="btn sm" onClick={() => onRecheck(true)}>다시 연결</button>
      </div>
      {host.status === 'none' && host.error === HOST_NOT_REGISTERED && (
        <div className="hc-body small">
          <div>
            <b>Host는 이미 설치되어 있습니다.</b> 이 확장만 등록하면 됩니다. 다시 설치하는 게 아니라 등록 정보에 이 확장을 추가하는 것이라 몇 초면 끝납니다.
          </div>
          <ol className="steps-guide">
            <li>
              <button className="btn primary sm" onClick={getInstaller}>⬇ 등록 파일 받기</button>{' '}
              {got && <span className="ok-text">받았습니다 (다운로드 폴더)</span>}
            </li>
            <li>받은 <b>Clipnote-Host-설치.bat</b>을 더블클릭 (Python·라이브러리·모델은 건너뜁니다)</li>
            <li>위의 <b>다시 연결</b>을 누릅니다.</li>
          </ol>
          <CopyInstallCommand />
        </div>
      )}
      {host.status === 'none' && host.error !== HOST_NOT_REGISTERED && host.error !== HOST_NOT_INSTALLED && (
        <div className="hc-body small">
          <div>
            <b>Host는 설치되어 있지만 지금 응답하지 않습니다.</b> 다시 설치할 필요는 없습니다. 위의 <b>다시 연결</b>을 눌러 보세요.
          </div>
          <div className="muted">
            계속 안 되면 로그 파일(%LOCALAPPDATA%\Clipnote\host\host.log)을 확인해 주세요. 오류: {host.error}
          </div>
        </div>
      )}
      {host.status === 'none' && host.error === HOST_NOT_INSTALLED && (
        <div className="hc-body small">
          <div className="muted">{host.error}</div>
          <div>
            Host는 <b>선택 사항</b>입니다. 없어도 녹화와 브라우저 받아쓰기는 됩니다. 설치하면 그래픽카드로 더 빠른 받아쓰기와
            Claude Code·Antigravity·Codex CLI 요약(API 키 없이)을 쓸 수 있습니다. (Windows 전용)
          </div>
          <ol className="steps-guide">
            <li>
              <button className="btn primary sm" onClick={getInstaller}>⬇ Host 설치 파일 받기</button>{' '}
              {got && <span className="ok-text">받았습니다 (다운로드 폴더)</span>}
            </li>
            <li>
              다운로드 폴더의 <b>Clipnote-Host-설치.bat</b>을 더블클릭합니다. 크롬이나 Windows가 경고하면 '유지' / '추가 정보 → 실행'을 누르세요.
            </li>
            <li>설치가 끝나면(몇 분) 위의 <b>다시 연결</b>을 누릅니다.</li>
          </ol>
          <CopyInstallCommand />
          <div className="muted">
            Python이 없어도 자동으로 준비하고, NVIDIA 그래픽카드가 있으면 가속도 자동으로 켭니다. 관리자 권한은 필요 없습니다. 설치 내용은{' '}
            <a href="https://github.com/chaerui7967/clipnote/blob/master/host/install.ps1" target="_blank" rel="noreferrer">여기서</a> 볼 수 있습니다.
          </div>
          <details>
            <summary className="muted">개발자: 저장소에서 직접 설치</summary>
            <pre className="mono">{cmd}</pre>
            <button className="btn sm" onClick={() => navigator.clipboard.writeText(cmd)}>명령 복사</button>
          </details>
        </div>
      )}
      {hello && compareVersion(hello.hostVersion, MIN_HOST_VERSION) < 0 && (
        <div className="hc-body small warn">
          Host가 오래된 버전(v{hello.hostVersion})이라 자동 업데이트를 하지 못했습니다. 이번 한 번만{' '}
          <button className="btn link" onClick={getInstaller}>설치 파일</button>을 다시 실행해 주세요. 다음부터는 자동으로 업데이트됩니다.
        </div>
      )}
      {hello && (
        <div className="hc-body small muted">
          <span>
            Host 업데이트는 자동입니다 (확장이 새 Host를 필요로 할 때만). 제거:{' '}
            <button className="btn link" onClick={() => downloadBat(hostUninstallerBat(), 'Clipnote-Host-제거.bat')}>제거 파일 받기</button>
          </span>
        </div>
      )}
      {hello && !hello.whisper.available && <div className="hc-body small warn">{hello.whisper.error}</div>}
    </section>
  );
}

/** 파일을 받지 않고 명령 한 줄로 설치 */
function CopyInstallCommand() {
  const [copied, setCopied] = useState(false);
  const cmd = hostInstallCommand(chrome.runtime.id);
  return (
    <details>
      <summary>파일 받기 대신 명령으로 설치 (파일 없이)</summary>
      <div className="small">
        아래 명령을 복사해 <b>Windows 터미널</b>이나 <b>PowerShell</b>에 붙여 넣고 Enter를 누르세요. 파일 방식과 똑같이 설치됩니다.
      </div>
      <pre className="mono">{cmd}</pre>
      <button
        className="btn sm"
        onClick={async () => {
          await navigator.clipboard.writeText(cmd);
          setCopied(true);
        }}
      >
        {copied ? '복사했습니다' : '명령 복사'}
      </button>
    </details>
  );
}

/** Host Whisper 모델 고르기 + 미리 받기 */
function HostWhisperDetail({ model, onModel, language, onLanguage, gpu }: {
  model: HostWhisperModel;
  onModel: (m: HostWhisperModel) => void;
  language: Settings['stt']['language'];
  onLanguage: (l: Settings['stt']['language']) => void;
  gpu: boolean;
}) {
  const [state, setState] = useState<{ busy: boolean; text?: string; error?: string }>({ busy: false });
  const [modelsVersion, setModelsVersion] = useState(0);
  useBroadcast((m) => {
    if (m.type === 'HOST_EVENT') setState((s) => (s.busy ? { ...s, text: m.message } : s));
  });
  const load = async () => {
    setState({ busy: true, text: '시작…' });
    try {
      const r = await hostCall<{ device: string; seconds: number }>({ type: 'stt.load', model }, 30 * 60_000);
      setState({ busy: false, text: `준비 완료 · ${r.device === 'cuda' ? '그래픽카드' : 'CPU'} · ${r.seconds}초` });
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    } finally {
      setModelsVersion((v) => v + 1); // 아래 모델 목록 새로고침
    }
  };
  return (
    <div className="detail">
      <label className="field">
        <span>모델</span>
        <select value={model} onChange={(e) => onModel(e.target.value as HostWhisperModel)}>
          {(Object.keys(HOST_MODELS) as HostWhisperModel[]).map((k) => (
            <option key={k} value={k}>{HOST_MODELS[k]}</option>
          ))}
        </select>
      </label>
      <LanguageSelect value={language} onChange={onLanguage} />
      <div className="field wide">
        <span>모델 미리 받기 (처음 한 번)</span>
        <div className="row-inline">
          <button className="btn" disabled={state.busy} onClick={load}>{state.busy ? '받는 중… (몇 분 걸릴 수 있음)' : '⬇ 지금 받기'}</button>
        </div>
        {state.text && <span>{state.text}</span>}
        {state.error && <div className="error">{state.error}</div>}
        <span>{gpu ? '그래픽카드(CUDA)로 실행합니다.' : '그래픽카드를 못 찾아 CPU로 실행합니다. small 모델을 추천합니다.'}</span>
      </div>
      <HostModelsFolder version={modelsVersion} />
    </div>
  );
}


const mbText = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)}GB` : `${Math.round(n / 1048576)}MB`);

/** Host 모델 폴더: 위치 바꾸기, 받은 모델 보기·지우기 */
function HostModelsFolder({ version }: { version: number }) {
  const [info, setInfo] = useState<HostModelsInfo>();
  const [dir, setDir] = useState('');
  const [msg, setMsg] = useState<{ text: string; error?: boolean }>();
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    try {
      const r = await hostCall<HostModelsInfo>({ type: 'models.info' }, 30_000);
      setInfo(r);
      setDir(r.dir);
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true });
    }
  };
  // 모델을 새로 받으면(version이 바뀌면) 목록을 다시 읽는다
  useEffect(() => {
    void refresh();
  }, [version]);

  const run = async (fn: () => Promise<HostModelsInfo>, ok: string) => {
    setBusy(true);
    try {
      const r = await fn();
      setInfo(r);
      setDir(r.dir);
      setMsg({ text: ok });
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  };

  const changeDir = (target: string) =>
    run(() => hostCall<HostModelsInfo>({ type: 'models.setDir', dir: target }, 30_000), '모델 폴더를 바꿨습니다. 기존 폴더의 모델은 옮기지 않으니 필요 없으면 지우세요.');

  /** 폴더 선택 창은 Host가 띄운다 (확장은 실제 경로를 알 수 없어서) */
  const pick = async () => {
    setBusy(true);
    setMsg({ text: '폴더 선택 창이 열렸습니다. 작업 표시줄도 확인해 보세요.' });
    try {
      const r = await hostCall<{ dir: string | null }>({ type: 'models.pickDir', initial: info?.dir }, 10 * 60_000);
      setBusy(false);
      if (!r.dir) return setMsg(undefined);
      if (r.dir === info?.dir) return setMsg({ text: '지금 쓰는 폴더와 같습니다.' });
      await changeDir(r.dir);
    } catch (e) {
      setBusy(false);
      setMsg({ text: (e as Error).message, error: true });
    }
  };

  const remove = (folder?: string) => {
    const what = folder ? `${folder.split('--').pop()} 모델을` : '이 폴더의 모델을 모두';
    if (!confirm(`${what} 지울까요? 다음에 쓸 때 다시 내려받습니다.`)) return;
    void run(() => hostCall<HostModelsInfo>({ type: 'models.delete', folder }, 60_000), '지웠습니다.');
  };

  return (
    <div className="field wide">
      <span>모델 저장 폴더 · '폴더 선택…'으로 고르거나, 경로를 직접 고친 뒤 '변경'</span>
      <div className="row-inline">
        <input type="text" value={dir} placeholder="예: D:\AI\clipnote-models" onChange={(e) => setDir(e.target.value)} />
        <button className="btn sm" disabled={busy} onClick={pick}>폴더 선택…</button>
        <button className="btn sm" disabled={busy || !dir.trim() || dir === info?.dir} title="경로를 직접 고쳐 넣었을 때 적용" onClick={() => changeDir(dir)}>변경</button>
        <button className="btn sm" disabled={busy} onClick={() => changeDir('')} title="%LOCALAPPDATA%\Clipnote\host\models">기본값</button>
      </div>
      {info && (
        <div className="models">
          {info.models.length === 0 && <span>받은 모델이 없습니다.</span>}
          {info.models.map((m) => (
            <div key={m.folder} className="model-row">
              <span>{m.name}{info.loaded && m.folder.endsWith(info.loaded) ? ' (사용 중)' : ''}</span>
              <span className="muted">{mbText(m.sizeBytes)}</span>
              <button className="btn sm" disabled={busy} onClick={() => remove(m.folder)}>삭제</button>
            </div>
          ))}
          {info.models.length > 1 && (
            <div className="model-row">
              <b>합계 {mbText(info.totalBytes)}</b>
              <span />
              <button className="btn sm" disabled={busy} onClick={() => remove()}>전체 삭제</button>
            </div>
          )}
        </div>
      )}
      {msg && <span className={msg.error ? 'error' : ''}>{msg.text}</span>}
    </div>
  );
}

/** 브라우저 로컬 Whisper 모델은 크롬 내부 캐시에 있어서 폴더를 고를 수 없다. 지우기만 제공한다. */
function BrowserModelsClear() {
  const [msg, setMsg] = useState<string>();
  const clear = async () => {
    if (!confirm('브라우저에 받아 둔 Whisper 모델을 모두 지울까요? 다음에 쓸 때 다시 내려받습니다.')) return;
    const names = (await caches.keys()).filter((k) => k.includes('transformers'));
    await Promise.all(names.map((k) => caches.delete(k)));
    const est = await navigator.storage.estimate().catch(() => undefined);
    setMsg(`지웠습니다.${est?.usage !== undefined ? ` 지금 확장이 쓰는 용량: ${mbText(est.usage)}` : ''}`);
  };
  return (
    <div className="field wide">
      <span>받은 모델 지우기</span>
      <div className="row-inline">
        <button className="btn sm" onClick={clear}>브라우저 모델 전체 삭제</button>
        {msg && <span className="small">{msg}</span>}
      </div>
      <span>브라우저 로컬 모델은 크롬 내부 저장소에 있어서 폴더를 바꿀 수 없습니다. 확장을 지우면 함께 지워집니다.</span>
    </div>
  );
}


/** 내보내기 파일 저장 위치 */
function SaveSection({ save, onChange }: { save: Settings['save']; onChange: (p: Partial<Settings['save']>) => void }) {
  const [folder, setFolder] = useState<string>();
  const [msg, setMsg] = useState<{ text: string; error?: boolean }>();
  useEffect(() => {
    getSaveFolder().then((h) => setFolder(h?.name)).catch(() => {});
  }, []);

  const pick = async () => {
    try {
      const h = await pickSaveFolder();
      if (!h) return;
      setFolder(h.name);
      onChange({ mode: 'folder' });
      setMsg({ text: `'${h.name}' 폴더에 저장합니다. 저장을 눌러 설정을 적용하세요.` });
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true });
    }
  };

  return (
    <section>
      <h2>저장 위치 <HelpLink to="setup-save" /></h2>
      <p className="muted small">영상(.webm), 자막(.srt/.vtt), 노트(.md)를 내보낼 때 저장할 곳입니다.</p>
      <div className="detail">
        <label className="radio wide">
          <input type="radio" checked={save.mode === 'downloads'} onChange={() => onChange({ mode: 'downloads' })} />
          <span>
            <b>다운로드 폴더 안</b>
            <span className="row-inline small">
              다운로드\
              <input type="text" value={save.subfolder} placeholder="비우면 다운로드 폴더에 바로" onChange={(e) => onChange({ subfolder: e.target.value })} />
            </span>
            <span className="muted small">하위 폴더는 '강의/미술사'처럼 여러 단계로 써도 됩니다. 다운로드 폴더 자체는 크롬 설정에서 바꿀 수 있습니다.</span>
          </span>
        </label>
        <label className="radio wide">
          <input type="radio" checked={save.mode === 'ask'} onChange={() => onChange({ mode: 'ask' })} />
          <span>
            <b>저장할 때마다 위치 묻기</b>
            <span className="muted small">파일마다 저장 창이 뜹니다. 마지막에 고른 폴더를 기억합니다.</span>
          </span>
        </label>
        <label className="radio wide">
          <input type="radio" checked={save.mode === 'folder'} disabled={!folder} onChange={() => onChange({ mode: 'folder' })} />
          <span>
            <b>내가 고른 폴더에 바로 저장</b>
            <span className="row-inline small">
              <span>{folder ? `📁 ${folder}` : '아직 고른 폴더가 없습니다'}</span>
              <button className="btn sm" type="button" onClick={pick}>폴더 선택…</button>
              {folder && (
                <button className="btn sm" type="button" onClick={async () => {
                  await clearSaveFolder();
                  setFolder(undefined);
                  if (save.mode === 'folder') onChange({ mode: 'downloads' });
                }}>해제</button>
              )}
            </span>
            <span className="muted small">D 드라이브 등 아무 폴더나 됩니다. 크롬을 다시 켜면 처음 저장할 때 한 번 더 허용을 물을 수 있습니다.</span>
          </span>
        </label>
        {msg && <span className={`wide ${msg.error ? 'error' : 'small'}`}>{msg.text}</span>}
      </div>
    </section>
  );
}

function LanguageSelect({ value, onChange }: { value: Settings['stt']['language']; onChange: (v: Settings['stt']['language']) => void }) {
  return (
    <label className="field">
      <span>기본 언어</span>
      <select value={value} onChange={(e) => onChange(e.target.value as Settings['stt']['language'])}>
        <option value="ko">한국어</option>
        <option value="en">English</option>
        <option value="ja">日本語</option>
        <option value="auto">자동 감지</option>
      </select>
    </label>
  );
}

/** 모델 고르기 + 미리 내려받기. 받은 모델은 브라우저 캐시에 남아 녹화할 때 바로 쓴다. */
function BrowserWhisperDetail({ model, onModel, language, onLanguage }: {
  model: BrowserWhisperModel;
  onModel: (m: BrowserWhisperModel) => void;
  language: Settings['stt']['language'];
  onLanguage: (l: Settings['stt']['language']) => void;
}) {
  const [state, setState] = useState<{ busy: boolean; percent?: number; text?: string; error?: string }>({ busy: false });
  const gpu = 'gpu' in navigator;

  const download = async () => {
    setState({ busy: true, percent: 0, text: '준비 중…' });
    const client = new WhisperClient(model, {
      onProgress: (percent, loaded, total) =>
        setState((s) => ({ ...s, percent, text: `${(loaded / 1048576).toFixed(0)}MB / ${(total / 1048576).toFixed(0)}MB` })),
      onStatus: (m) => setState((s) => ({ ...s, text: m })),
    });
    try {
      const t0 = performance.now();
      const device = await client.load();
      const sec = ((performance.now() - t0) / 1000).toFixed(1);
      setState({ busy: false, percent: 100, text: `준비 완료 · ${device === 'webgpu' ? '그래픽카드(WebGPU)' : 'CPU(WASM)'}로 실행 · ${sec}초` });
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    } finally {
      client.dispose();
    }
  };

  return (
    <div className="detail">
      <label className="field">
        <span>모델</span>
        <select value={model} onChange={(e) => onModel(e.target.value as BrowserWhisperModel)}>
          {(Object.keys(BROWSER_MODELS) as BrowserWhisperModel[]).map((k) => (
            <option key={k} value={k}>{BROWSER_MODELS[k].label} · {BROWSER_MODELS[k].size} · {BROWSER_MODELS[k].note}</option>
          ))}
        </select>
      </label>
      <LanguageSelect value={language} onChange={onLanguage} />
      <div className="field wide">
        <span>모델 미리 받기 (처음 한 번)</span>
        <div className="row-inline">
          <button className="btn" disabled={state.busy} onClick={download}>{state.busy ? '받는 중…' : '⬇ 지금 받기'}</button>
          {state.percent !== undefined && <div className="bar"><i style={{ width: `${state.percent}%` }} /></div>}
        </div>
        {state.text && <span>{state.text}</span>}
        {state.error && <div className="error">{state.error}</div>}
        <span>
          미리 받지 않아도 첫 녹화 때 자동으로 받습니다. 그래픽카드 가속(WebGPU): {gpu ? '사용 가능' : '사용 불가 · CPU로 실행 (느림)'}.
          받은 모델은 브라우저에 저장되고, 소리는 밖으로 나가지 않습니다.
        </span>
      </div>
      <BrowserModelsClear />
    </div>
  );
}

function Options() {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  const [keys, setKeys] = useState<ApiKeys>({});
  const [saved, setSaved] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [host, setHost] = useState<HostState>({ status: 'checking' });

  const checkHost = async (reconnect: boolean) => {
    setHost({ status: 'checking' });
    if (reconnect) await chrome.runtime.sendMessage({ target: 'bg', type: 'HOST_RECONNECT' }).catch(() => {});
    try {
      const hello = await hostCall<HostHello>({ type: 'hello', protocol: 1 }, 20_000);
      setHost({ status: 'ok', hello });
    } catch (e) {
      setHost({ status: 'none', error: (e as Error).message });
    }
  };
  useEffect(() => {
    void checkHost(false);
  }, []);

  useEffect(() => {
    Promise.all([loadSettings(), loadKeys()]).then(([a, b]) => {
      setS(a);
      setKeys(b);
      setLoaded(true);
    });
  }, []);

  const set = <K extends keyof Settings>(k: K, patch: Partial<Settings[K]>) => setS((x) => ({ ...x, [k]: { ...x[k], ...patch } }));
  const sumId: SumId = s.summary.engine === 'cli' ? s.summary.cli : 'cloud';

  const save = async () => {
    // 키를 넣은 API 도메인만 접근 권한을 요청한다 (사용자 클릭 안에서 요청해야 함)
    const origins: string[] = [];
    if (keys.openai?.trim()) origins.push(ORIGINS.openai);
    if (keys.anthropic?.trim()) origins.push(ORIGINS.anthropic);
    let granted = true;
    if (origins.length) granted = await chrome.permissions.request({ origins });
    await saveSettings(s);
    await saveKeys({ openai: keys.openai?.trim() || undefined, anthropic: keys.anthropic?.trim() || undefined });
    setSaved(granted ? '저장했습니다.' : '저장했지만 API 접근 권한을 허용하지 않아 받아쓰기·요약이 동작하지 않습니다.');
    setTimeout(() => setSaved(undefined), 4000);
  };

  if (!loaded) return null;
  const audioOut = s.stt.engine === 'cloud';
  const hello = host.status === 'ok' ? host.hello : null;
  const sttCards = STT_CARDS.map((c) => (c.id === 'host' ? { ...c, ready: !!hello?.whisper.available } : c));
  const sumCards = SUM_CARDS.map((c) => (c.id === 'cloud' ? c : { ...c, ready: !!hello?.clis.some((x) => x.id === c.id) }));
  const cliInfo = hello?.clis.find((x) => x.id === s.summary.cli);

  return (
    <div className="page">
      <h1>
        <Logo size={22} /> Clipnote 설정
        <a className="guide-link" href={chrome.runtime.getURL('/welcome.html')} target="_blank" rel="noreferrer">사용법 보기</a>
      </h1>
      <HostCard host={host} onRecheck={checkHost} />

      <section>
        <h2>받아쓰기 (STT) <HelpLink to="setup-stt" /></h2>
        <p className="muted small">녹화한 소리를 글자로 바꾸는 엔진입니다.</p>
        <Cards cards={sttCards} value={s.stt.engine} onPick={(engine) => set('stt', { engine })} />
        {s.stt.engine === 'host' ? (
          <HostWhisperDetail model={s.stt.hostModel} onModel={(hostModel) => set('stt', { hostModel })} language={s.stt.language} onLanguage={(language) => set('stt', { language })} gpu={!!hello?.gpu.cuda} />
        ) : s.stt.engine === 'browser' ? (
          <BrowserWhisperDetail model={s.stt.browserModel} onModel={(browserModel) => set('stt', { browserModel })} language={s.stt.language} onLanguage={(language) => set('stt', { language })} />
        ) : (
        <div className="detail">
          <label className="field">
            <span>모델</span>
            <select value={s.stt.cloudModel} onChange={(e) => set('stt', { cloudModel: e.target.value as Settings['stt']['cloudModel'] })}>
              <option value="whisper-1">whisper-1 · 문장별 타임스탬프 (추천)</option>
              <option value="gpt-4o-mini-transcribe">gpt-4o-mini-transcribe · 저렴, 타임스탬프 없음</option>
              <option value="gpt-4o-transcribe">gpt-4o-transcribe · 정확, 타임스탬프 없음</option>
            </select>
          </label>
          <label className="field">
            <span>OpenAI API 키</span>
            <input type="password" placeholder="sk-..." value={keys.openai ?? ''} onChange={(e) => setKeys({ ...keys, openai: e.target.value })} />
          </label>
          <label className="field">
            <span>기본 언어</span>
            <select value={s.stt.language} onChange={(e) => set('stt', { language: e.target.value as Settings['stt']['language'] })}>
              <option value="ko">한국어</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="auto">자동 감지</option>
            </select>
          </label>
        </div>
        )}
      </section>

      <section>
        <h2>요약 <HelpLink to="setup-summary" /></h2>
        <p className="muted small">
          받아 적은 글을 요약 노트로 정리하는 엔진입니다. CLI는 Clipnote Host가 이 PC에서 찾은 것만 고를 수 있습니다. CLI가 회색이면{' '}
          <a href={chrome.runtime.getURL('/welcome.html#setup-cli')} target="_blank" rel="noreferrer">CLI 로그인 방법</a>을 보세요.
        </p>
        <Cards cards={sumCards} value={sumId} onPick={(id) => set('summary', id === 'cloud' ? { engine: 'cloud' } : { engine: 'cli', cli: id })} />
        <div className="detail">
          {s.summary.engine === 'cli' ? (
            <>
              <div className="field wide">
                <span>실행</span>
                <div className="small">
                  {cliInfo ? (
                    <>
                      <span className="mono">{cliInfo.path}</span> · {cliInfo.version}
                    </>
                  ) : (
                    'Host 연결 후 표시됩니다.'
                  )}
                  <br />
                  빈 임시 폴더에서 도구(파일·명령) 사용을 끈 채로 실행하고, 받아 적은 글은 입력으로만 넘깁니다. 로그인이 풀려 있으면 터미널에서{' '}
                  <span className="mono">{s.summary.cli}</span>를 한 번 실행해 로그인하세요.
                </div>
              </div>
              <label className="field">
                <span>모델 (비우면 CLI 기본값)</span>
                <input
                  type="text"
                  list={`models-${s.summary.cli}`}
                  value={s.summary.cliModels[s.summary.cli]}
                  placeholder={CLI_MODEL_HINT[s.summary.cli]}
                  onChange={(e) => set('summary', { cliModels: { ...s.summary.cliModels, [s.summary.cli]: e.target.value.trim() } })}
                />
                <datalist id={`models-${s.summary.cli}`}>
                  {CLI_MODEL_SUGGEST[s.summary.cli].map((m) => <option key={m} value={m} />)}
                </datalist>
                <span>
                  목록은 예시입니다. CLI가 지원하는 모델 이름이면 무엇이든 됩니다. 실제로 쓰인 모델은 요약 결과 화면에 표시됩니다.
                </span>
              </label>
              <label className="field">
                <span>제한 시간</span>
                <select value={s.summary.cliTimeoutSec} onChange={(e) => set('summary', { cliTimeoutSec: Number(e.target.value) })}>
                  <option value={180}>3분</option>
                  <option value={300}>5분</option>
                  <option value={600}>10분</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <label className="field">
                <span>모델</span>
                <input type="text" value={s.summary.model} onChange={(e) => set('summary', { model: e.target.value })} />
              </label>
              <label className="field">
                <span>Anthropic API 키</span>
                <input type="password" placeholder="sk-ant-..." value={keys.anthropic ?? ''} onChange={(e) => setKeys({ ...keys, anthropic: e.target.value })} />
              </label>
              <label className="field">
                <span>정리 깊이</span>
                <select value={s.summary.effort} onChange={(e) => set('summary', { effort: e.target.value as Settings['summary']['effort'] })}>
                  <option value="low">빠르게 (low)</option>
                  <option value="medium">보통 (medium)</option>
                  <option value="high">꼼꼼하게 (high)</option>
                </select>
              </label>
            </>
          )}
          <label className="field">
            <span>템플릿</span>
            <select value={s.summary.template} onChange={(e) => set('summary', { template: e.target.value as Settings['summary']['template'] })}>
              <option value="lecture">강의 노트</option>
              <option value="meeting">회의록</option>
              <option value="brief">간단 요약</option>
              <option value="custom">직접 입력</option>
            </select>
          </label>
          {s.summary.template === 'custom' && (
            <label className="field wide">
              <span>요약 지시문</span>
              <textarea value={s.summary.customPrompt} placeholder="예: 핵심 개념을 표로 정리하고, 시험에 나올 만한 내용을 따로 표시해 줘" onChange={(e) => set('summary', { customPrompt: e.target.value })} />
            </label>
          )}
        </div>
      </section>

      <section>
        <h2>영상</h2>
        <div className="detail">
          <label className="field">
            <span>최대 화질</span>
            <select value={s.video.maxHeight} onChange={(e) => set('video', { maxHeight: Number(e.target.value) as Settings['video']['maxHeight'] })}>
              <option value={0}>원본 크기</option>
              <option value={1080}>1080p</option>
              <option value={720}>720p</option>
            </select>
          </label>
          <label className="field">
            <span>비트레이트</span>
            <select value={s.video.bitsPerSecond} onChange={(e) => set('video', { bitsPerSecond: Number(e.target.value) })}>
              <option value={2_500_000}>2.5 Mbps (작은 파일)</option>
              <option value={6_000_000}>6 Mbps (기본)</option>
              <option value={12_000_000}>12 Mbps (고화질)</option>
            </select>
          </label>
        </div>
      </section>

      <SaveSection save={s.save} onChange={(p) => set('save', p)} />

      <div className="privacy">
        <b>지금 설정에서 밖으로 나가는 것</b>
        <div className={audioOut ? 'out' : 'in'}>오디오: {audioOut ? 'OpenAI 서버로 전송' : '내 컴퓨터에서만 처리'}</div>
        <div className="out">받아 적은 텍스트: {sumId === 'cloud' ? 'Anthropic 서버로 전송 (API)' : `${CLI_COMPANY[sumId]} 서버로 전송 (${sumId} CLI)`}</div>
        <div className="in">녹화 영상: 항상 내 컴퓨터(브라우저 저장소)에만 저장</div>
        <div className="muted small">API 키는 이 컴퓨터의 크롬 저장소에만 보관하고, 해당 API를 부를 때만 씁니다.</div>
      </div>

      <div className="savebar">
        {saved && <span className="muted">{saved}</span>}
        <button className="btn primary" onClick={save}>저장</button>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Options />);
