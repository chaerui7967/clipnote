import { useEffect, useRef, useState } from 'react';
import { db } from '@/core/db';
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
    const onChange = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && changes.openRecording?.newValue) void openFromStorage();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);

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
      case 'WARN':
        setLive((l) => (l.warnings.includes(m.message) ? l : { ...l, warnings: [...l.warnings, m.message] }));
        break;
      case 'SESSION_ERROR':
        setError(m.message);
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
          <button className="btn sm" onClick={() => chrome.runtime.openOptionsPage()} title="설정">⚙</button>
        </nav>
      </header>
      {error && <div className="error banner">{error}</div>}
      {view.kind === 'live' && <LiveView session={session} live={live} />}
      {view.kind === 'library' && <Library onOpen={(id) => setView({ kind: 'detail', id })} />}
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

function LiveView({ session, live }: { session: Session; live: Live }) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [live.segments.length]);

  if (session.state === 'idle') return <div className="empty">진행 중인 녹화가 없습니다.</div>;
  if (session.state === 'arming' || session.state === 'selecting') {
    return <div className="empty">페이지에서 녹화할 영상을 고르세요.<br /><span className="small">영상을 클릭하거나 드래그로 영역을 지정 · ESC 취소</span></div>;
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

function Library({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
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
  const list = recs.filter((r) => !q.trim() || r.title.includes(q.trim()) || hits?.has(r.id));
  return (
    <div className="library">
      <input type="text" placeholder="제목이나 받아쓰기 내용 검색" value={q} onChange={(e) => setQ(e.target.value)} />
      {list.length === 0 && <div className="empty">{recs.length ? '찾는 녹화가 없습니다.' : '아직 녹화가 없습니다. 툴바의 Clipnote 아이콘을 눌러 시작하세요.'}</div>}
      {list.map((r) => <Row key={r.id} rec={r} onOpen={onOpen} />)}
    </div>
  );
}

function Row({ rec, onOpen }: { rec: Recording; onOpen: (id: string) => void }) {
  const thumb = useObjectUrl(rec.thumb);
  const badge = {
    recording: <span className="badge rec">녹화 중</span>,
    processing: <span className="badge proc">정리 중</span>,
    done: null,
    error: <span className="badge err">오류</span>,
  }[rec.status];
  return (
    <button className="row" onClick={() => onOpen(rec.id)}>
      {thumb ? <img className="thumb" src={thumb} alt="" /> : <div className="thumb" />}
      <div className="meta">
        <div className="title">{rec.title}</div>
        <div className="muted small">
          {new Date(rec.createdAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' })} · {clock(rec.durationMs)} {badge}
        </div>
      </div>
    </button>
  );
}
