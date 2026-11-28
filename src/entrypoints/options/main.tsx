import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { WhisperClient } from '@/core/stt/browser-whisper';
import {
  type ApiKeys,
  BROWSER_MODELS,
  type BrowserWhisperModel,
  DEFAULT_SETTINGS,
  loadKeys,
  loadSettings,
  ORIGINS,
  saveKeys,
  saveSettings,
  type Settings,
} from '@/core/settings';
import '@/ui/base.css';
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
  { id: 'host', name: '로컬 Host Whisper', where: '내 PC · 크롬 밖', desc: '같은 Whisper를 Clipnote Host가 그래픽카드로 돌립니다.', tags: [['무료', 'good'], ['Host 설치 필요'], ['준비 중']], ready: false },
];

type SumId = 'cloud' | 'claude' | 'gemini' | 'codex';
const SUM_CARDS: EngineCard<SumId>[] = [
  { id: 'cloud', name: '클라우드 API (Claude)', where: '회사 서버', desc: 'Claude API를 내 API 키로 직접 호출합니다.', tags: [['API 키 필요'], ['쓴 만큼 과금']], ready: true },
  { id: 'claude', name: 'Claude Code CLI', where: '내 PC에서 실행 → Anthropic', desc: '설치된 claude 명령으로 요약합니다.', tags: [['API 키 불필요', 'good'], ['Host 필요'], ['준비 중']], ready: false },
  { id: 'gemini', name: 'Gemini CLI', where: '내 PC에서 실행 → Google', desc: '설치된 gemini 명령으로 요약합니다.', tags: [['API 키 불필요', 'good'], ['Host 필요'], ['준비 중']], ready: false },
  { id: 'codex', name: 'Codex CLI', where: '내 PC에서 실행 → OpenAI', desc: '설치된 codex 명령으로 요약합니다.', tags: [['API 키 불필요', 'good'], ['Host 필요'], ['준비 중']], ready: false },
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
    </div>
  );
}

function Options() {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  const [keys, setKeys] = useState<ApiKeys>({});
  const [saved, setSaved] = useState<string>();
  const [loaded, setLoaded] = useState(false);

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

  return (
    <div className="page">
      <h1><Logo size={22} /> Clipnote 설정</h1>

      <section>
        <h2>받아쓰기 (STT)</h2>
        <p className="muted small">녹화한 소리를 글자로 바꾸는 엔진입니다.</p>
        <Cards cards={STT_CARDS} value={s.stt.engine} onPick={(engine) => set('stt', { engine })} />
        {s.stt.engine === 'browser' ? (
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
        <h2>요약</h2>
        <p className="muted small">받아 적은 글을 요약 노트로 정리하는 엔진입니다. CLI 요약은 Clipnote Host가 나오면 쓸 수 있습니다.</p>
        <Cards cards={SUM_CARDS} value={sumId} onPick={(id) => set('summary', id === 'cloud' ? { engine: 'cloud' } : { engine: 'cli', cli: id })} />
        <div className="detail">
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

      <div className="privacy">
        <b>지금 설정에서 밖으로 나가는 것</b>
        <div className={audioOut ? 'out' : 'in'}>오디오: {audioOut ? 'OpenAI 서버로 전송' : '내 컴퓨터에서만 처리'}</div>
        <div className="out">받아 적은 텍스트: {sumId === 'cloud' ? 'Anthropic 서버로 전송' : '선택한 CLI 회사 서버로 전송'}</div>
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
