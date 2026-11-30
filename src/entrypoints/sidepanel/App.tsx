import { useEffect, useRef, useState } from 'react';
import { db, deleteRecording, markInterrupted } from '@/core/db';
import { deleteVideo } from '@/core/opfs';
import { clock } from '@/core/format';
import { send } from '@/core/messages';
import type { FinalizeStep, Recording, Segment, Session } from '@/core/types';
import { useBroadcast, useLive, useObjectUrl } from '@/ui/hooks';
import { Logo } from '@/ui/Logo';
import { Detail } from './Detail';

type View = { kind: 'live' } | { kind: 'library' } | { kind: 'detail'; id: string };

interface Live {
  recordingId?: string;
  elapsedMs: number;
  sizeBytes: number;
  paused: boolean;
  segments: Segment[];
  steps: Partial<Record<FinalizeStep, { done: boolean; detail?: string }>>;
  warnings: string[];
  model?: { percent: number; label: string; done: boolean };
}

const EMPTY_LIVE: Live = { elapsedMs: 0, sizeBytes: 0, paused: false, segments: [], steps: {}, warnings: [] };

export function App() {
  const [session, setSession] = useState<Session>({ state: 'idle' });
  const [view, setView] = useState<View>({ kind: 'library' });
  const [live, setLive] = useState<Live>(EMPTY_LIVE);
  const [error, setError] = useState<string>();

  useEffect(() => {
    send<Session>({ target: 'bg', type: 'GET_SESSION' })
      .then((s) => {
        setSession(s);
        if (s.state !== 'idle') setView({ kind: 'live' });
      })
      .catch(() => {});
    // 팝업의 '최근 녹화'에서 고른 항목 열기
    const openFromStorage = async () => {
      const { openRecording } = await chrome.storage.session.get('openRecording');
      if (typeof openRecording === 'string') {
        setView({ kind: 'detail', id: openRecording });
        await chrome.storage.session.remove('openRecording');
      }
    };
    void openFromStorage();
    // 패널이 열리기 전에 생긴 오류 (예: 녹화 시작 실패)
    chrome.storage.session.get('lastError').then(({ lastError }) => {
      const le = lastError as { message: string; at: number } | undefined;
      if (le && Date.now() - le.at < 60_000) {
        setError(le.message);
        setView({ kind: 'live' });
      }
    });
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes.openRecording?.newValue) void openFromStorage();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

  // 영역 선택 중에 사이드 패널에 포커스가 있어도 ESC로 취소되게
  useEffect(() => {
    if (session.state !== 'selecting' && session.state !== 'arming') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelSelect();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [session.state]);

  useBroadcast((m) => {
    switch (m.type) {
      case 'SESSION_STATE':
        setSession((s) => ({ ...s, state: m.state, recordingId: m.recordingId ?? s.recordingId }));
        if (m.state === 'arming' || m.state === 'selecting') {
          setLive(EMPTY_LIVE);
          setError(undefined);
          setView({ kind: 'live' });
        }
        if (m.state === 'recording') setLive((l) => ({ ...l, recordingId: m.recordingId }));
        break;
      case 'REC_TICK':
        setLive((l) => ({ ...l, elapsedMs: m.elapsedMs, sizeBytes: m.sizeBytes, paused: m.paused }));
        break;
      case 'STT_SEGMENT':
        setLive((l) => ({ ...l, recordingId: m.recordingId, segments: [...l.segments, ...m.segments] }));
        break;
      case 'FINALIZE_PROGRESS':
        setLive((l) => ({ ...l, steps: { ...l.steps, [m.step]: { done: m.done, detail: m.detail } } }));
        break;
      case 'MODEL_PROGRESS':
        setLive((l) => ({ ...l, model: { percent: m.percent, label: m.label, done: m.done } }));
        break;
      case 'WARN':
        setLive((l) => (l.warnings.includes(m.message) ? l : { ...l, warnings: [...l.warnings, m.message] }));
        break;
      case 'SESSION_ERROR':
        setError(m.message);
        if (m.code === 'ARM_FAILED') setView({ kind: 'live' });
        break;
      case 'SESSION_DONE':
        setView({ kind: 'detail', id: m.recordingId });
        break;
    }
  });

  return (
    <div className="panel">
      <header>
        <Logo size={18} /> <b>Clipnote</b>
        <StateBadge state={session.state} />
        <nav>
          {session.state !== 'idle' && view.kind !== 'live' && (
            <button className="btn sm" onClick={() => setView({ kind: 'live' })}>진행 중</button>
          )}
          <button className="btn sm" onClick={() => setView({ kind: 'library' })}>라이브러리</button>
          <button className="btn sm" onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/welcome.html') })} title="사용법">?</button>
          <button className="btn sm" onClick={() => chrome.runtime.openOptionsPage()} title="설정">⚙</button>
        </nav>
      </header>
      {error && <div className="error banner">{error}</div>}
      {view.kind === 'live' && <LiveView session={session} live={live} hasError={!!error} />}
      {view.kind === 'library' && <Library session={session} onOpen={(id) => setView({ kind: 'detail', id })} />}
      {view.kind === 'detail' && <Detail id={view.id} onBack={() => setView({ kind: 'library' })} />}
    </div>
  );
}

function StateBadge({ state }: { state: Session['state'] }) {
  if (state === 'recording') return <span className="badge rec">● 녹화 중</span>;
  if (state === 'paused') return <span className="badge rec">❚❚ 일시정지</span>;
  if (state === 'finalizing') return <span className="badge proc">처리 중</span>;
  if (state === 'selecting' || state === 'arming') return <span className="badge proc">영역 선택 중</span>;
  return null;
}

function cancelSelect(): void {
  void send({ target: 'bg', type: 'SELECT_CANCEL' });
}

function LiveView({ session, live, hasError }: { session: Session; live: Live; hasError: boolean }) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [live.segments.length]);

  if (session.state === 'idle') {
    return (
      <>
        <div className="empty">
          {hasError ? '위 오류 때문에 녹화를 시작하지 못했습니다.' : '진행 중인 녹화가 없습니다.'}
          <br /><span className="small">녹화할 탭에서 툴바의 Clipnote 아이콘을 누르면 바로 영역 선택이 시작됩니다.</span>
        </div>
        <DebugLog />
      </>
    );
  }
  if (session.state === 'arming' || session.state === 'selecting') {
    return (
      <>
        <div className="empty">
          페이지에서 녹화할 영상을 고르세요.<br /><span className="small">영상을 클릭하거나 드래그로 영역을 지정</span>
          <div style={{ marginTop: 12 }}>
            <button className="btn" onClick={cancelSelect}>선택 취소 (ESC)</button>
          </div>
        </div>
        <DebugLog />
      </>
    );
  }

  const rec = session.state === 'recording' || session.state === 'paused';
  return (
    <div className="live">
      {rec && (
        <div className="controls">
          <span className="mono time">{clock(live.elapsedMs)}</span>
          <span className="muted small mono">{(live.sizeBytes / 1048576).toFixed(1)} MB</span>
          <button className="btn sm" onClick={() => send({ target: 'bg', type: 'REC_CONTROL', action: session.state === 'paused' ? 'resume' : 'pause' })}>
            {session.state === 'paused' ? '재개' : '일시정지'}
          </button>
          <button className="btn sm danger" onClick={() => send({ target: 'bg', type: 'REC_CONTROL', action: 'stop' })}>■ 정지</button>
        </div>
      )}
      {live.model && !live.model.done && (
        <div className="model">
          <div className="small">{live.model.label} · {live.model.percent}%</div>
          <div className="bar"><i style={{ width: `${live.model.percent}%` }} /></div>
          <div className="muted small">처음 한 번만 받습니다. 받는 동안 녹화는 계속되고, 받아쓰기는 받은 뒤 이어서 합니다.</div>
        </div>
      )}
      {live.model?.done && live.segments.length === 0 && rec && <div className="muted small">{live.model.label}</div>}
      {session.state === 'finalizing' && <Steps steps={live.steps} />}
      {live.warnings.map((w) => <div key={w} className="warn">{w}</div>)}
      <div className="lines" ref={listRef}>
        {live.segments.length === 0 && rec && <div className="muted small pending">첫 받아쓰기는 약 30초 뒤에 나옵니다…</div>}
        {live.segments.map((s, i) => (
          <div key={i} className="line">
            <span className="ts mono">{clock(s.startMs)}</span>
            <span>{s.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 배경 스크립트가 남긴 진단 로그 (문제 생겼을 때 그대로 복사해 전달용) */
function DebugLog() {
  const [lines, setLines] = useState<string[]>([]);
  useEffect(() => {
    const load = () => chrome.storage.session.get('debugLog').then(({ debugLog }) => setLines(Array.isArray(debugLog) ? (debugLog as string[]) : []));
    void load();
    const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && c.debugLog) void load();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);
  return (
    <details className="debug">
      <summary>진단 로그 ({lines.length})</summary>
      {lines.length === 0 ? (
        <div className="muted small">아직 기록이 없습니다. 아이콘을 눌렀는데도 여기 아무것도 안 생기면, 확장을 새로고침했는지 확인해 주세요.</div>
      ) : (
        <>
          <pre className="mono">{lines.join('\n')}</pre>
          <button className="btn sm" onClick={() => navigator.clipboard.writeText(lines.join('\n'))}>복사</button>
        </>
      )}
    </details>
  );
}

const STEP_LABELS: Record<FinalizeStep, string> = { video: '영상 파일 정리', stt: '받아쓰기 마무리', summary: '요약 노트 만들기' };

function Steps({ steps }: { steps: Live['steps'] }) {
  return (
    <ul className="steps">
      {(Object.keys(STEP_LABELS) as FinalizeStep[]).map((k) => {
        const st = steps[k];
        return (
          <li key={k} className={st?.done ? 'ok' : st ? 'run' : ''}>
            <span className="ic">{st?.done ? '✓' : ''}</span>
            <div>{STEP_LABELS[k]}{st?.detail && <small className="muted"> · {st.detail}</small>}</div>
          </li>
        );
      })}
    </ul>
  );
}

/** 지금 실제로 녹화·정리 중인 항목만 지우지 못하게 한다 */
function isBusy(r: Recording, session: Session): boolean {
  return session.state !== 'idle' && session.recordingId === r.id && (r.status === 'recording' || r.status === 'processing');
}

async function removeOne(id: string): Promise<void> {
  await deleteVideo(id);
  await deleteRecording(id);
}

function Library({ onOpen, session }: { onOpen: (id: string) => void; session: Session }) {
  const busy = (r: Recording) => isBusy(r, session);
  const [q, setQ] = useState('');
  const [usage, setUsage] = useState<string>();
  const recs = useLive(() => db.recordings.orderBy('createdAt').reverse().toArray(), [], [] as Recording[]);
  const hits = useLive(
    async () => {
      const term = q.trim();
      if (!term) return null;
      const segs = await db.segments.filter((s) => s.text.includes(term)).toArray();
      return new Set(segs.map((s) => s.recordingId));
    },
    [q],
    null as Set<string> | null,
  );
  // 진행 중인 녹화가 아닌데 '녹화 중'으로 남은 기록은 오류로 정리
  useEffect(() => {
    if (session.state === 'idle') void markInterrupted();
  }, [session.state]);
  useEffect(() => {
    navigator.storage.estimate().then((e) => setUsage(`${((e.usage ?? 0) / 1048576).toFixed(0)}MB 사용 중`)).catch(() => {});
  }, [recs.length]);

  const list = recs.filter((r) => !q.trim() || r.title.includes(q.trim()) || hits?.has(r.id));
  const removable = recs.filter((r) => !busy(r));

  const remove = async (r: Recording) => {
    if (!confirm(`"${r.title}" 녹화와 받아쓰기, 요약을 지울까요? 되돌릴 수 없습니다.`)) return;
    await removeOne(r.id);
  };

  const clearAll = async () => {
    if (!removable.length) return;
    if (!confirm(`녹화 ${removable.length}개를 모두 지울까요? 영상, 받아쓰기, 요약이 전부 지워지고 되돌릴 수 없습니다.`)) return;
    for (const r of removable) await removeOne(r.id);
  };

  return (
    <div className="library">
      <input type="text" placeholder="제목이나 받아쓰기 내용 검색" value={q} onChange={(e) => setQ(e.target.value)} />
      {recs.length > 0 && (
        <div className="libbar muted small">
          <span>녹화 {recs.length}개{usage && ` · ${usage}`}</span>
          <button className="btn sm" disabled={!removable.length} onClick={clearAll}>전체 삭제</button>
        </div>
      )}
      {list.length === 0 && <div className="empty">{recs.length ? '찾는 녹화가 없습니다.' : '아직 녹화가 없습니다. 툴바의 Clipnote 아이콘을 눌러 시작하세요.'}</div>}
      {list.map((r) => <Row key={r.id} rec={r} busy={busy(r)} onOpen={onOpen} onRemove={() => remove(r)} />)}
    </div>
  );
}

function Row({ rec, busy, onOpen, onRemove }: { rec: Recording; busy: boolean; onOpen: (id: string) => void; onRemove: () => void }) {
  const thumb = useObjectUrl(rec.thumb);
  const badge = {
    recording: <span className="badge rec">녹화 중</span>,
    processing: <span className="badge proc">정리 중</span>,
    done: null,
    error: <span className="badge err">오류</span>,
  }[rec.status];
  return (
    <div className="row">
      <button className="open" onClick={() => onOpen(rec.id)}>
        {thumb ? <img className="thumb" src={thumb} alt="" /> : <div className="thumb" />}
        <div className="meta">
          <div className="title" title={rec.title}>{rec.title}</div>
          <div className="muted small">
            {new Date(rec.createdAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })} · {clock(rec.durationMs)} {badge}
          </div>
        </div>
      </button>
      <button className="del" title={busy ? '진행 중에는 지울 수 없습니다' : '이 녹화 삭제'} aria-label="삭제" disabled={busy} onClick={onRemove}>✕</button>
    </div>
  );
}
