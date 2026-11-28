import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { db } from '@/core/db';
import { clock } from '@/core/format';
import { send } from '@/core/messages';
import { loadKeys, loadSettings } from '@/core/settings';
import type { Recording, Session } from '@/core/types';
import '@/ui/base.css';
import { useLive, useObjectUrl } from '@/ui/hooks';
import { Logo } from '@/ui/Logo';
import './popup.css';

function Popup() {
  const [session, setSession] = useState<Session>({ state: 'idle' });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  const [tab, setTab] = useState<chrome.tabs.Tab>();
  const recent = useLive(() => db.recordings.orderBy('createdAt').reverse().limit(3).toArray(), [], [] as Recording[]);

  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTab(t));
    send<Session>({ target: 'bg', type: 'GET_SESSION' }).then(setSession).catch(() => {});
    Promise.all([loadSettings(), loadKeys()]).then(([s, k]) => {
      const m: string[] = [];
      if (s.stt.engine === 'cloud' && !k.openai) m.push('받아쓰기(OpenAI)');
      if (s.summary.engine === 'cloud' && !k.anthropic) m.push('요약(Anthropic)');
      setMissing(m);
    });
  }, []);

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!tab?.id) throw new Error('현재 탭을 찾지 못했습니다.');
      // 사이드 패널은 사용자 클릭 처리 안에서 다른 await보다 먼저 열어야 한다
      chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
      const r = await send<{ ok: boolean; error?: string }>({ target: 'bg', type: 'SESSION_ARM', tabId: tab.id });
      if (!r.ok) throw new Error(r.error);
      window.close();
    } catch (e) {
      const m = (e as Error).message ?? '';
      setError(/Cannot access|chrome:\/\/|cannot be scripted|Extension manifest/i.test(m)
        ? '이 페이지(크롬 내부 페이지, 웹 스토어 등)에서는 녹화할 수 없습니다.'
        : m || '녹화를 시작하지 못했습니다.');
      setBusy(false);
    }
  };

  const recording = session.state === 'recording' || session.state === 'paused';

  return (
    <div className="popup">
      <div className="brand"><Logo /> Clipnote</div>
      {recording ? (
        <div className="live">
          <span className="dot-rec" /> {session.state === 'paused' ? '일시정지됨' : '녹화 중'}
          <button className="btn danger sm" onClick={() => send({ target: 'bg', type: 'REC_CONTROL', action: 'stop' })}>■ 정지</button>
        </div>
      ) : session.state === 'finalizing' ? (
        <div className="live muted">이전 녹화를 정리하고 있습니다…</div>
      ) : (
        <button className="btn primary start" disabled={busy} onClick={start}>
          영역 선택해서 녹화 <span className="kbd">Alt+Shift+C</span>
        </button>
      )}
      {error && <div className="error" style={{ marginTop: 10 }}>{error}</div>}
      {missing.length > 0 && (
        <div className="warn" style={{ marginTop: 10 }}>
          API 키가 없어 {missing.join(', ')}를 건너뜁니다. 녹화는 됩니다.{' '}
          <button className="btn link" onClick={() => chrome.runtime.openOptionsPage()}>설정</button>
        </div>
      )}
      <h4>최근 녹화</h4>
      {recent.length === 0 && <div className="muted small">아직 녹화가 없습니다.</div>}
      {recent.map((r) => <RecentRow key={r.id} rec={r} tab={tab} />)}
      <div className="foot">
        <button className="btn link" onClick={() => openPanel(tab)}>라이브러리 열기</button>
        <button className="btn link" onClick={() => chrome.runtime.openOptionsPage()}>⚙ 설정</button>
      </div>
    </div>
  );
}

async function openPanel(tab: chrome.tabs.Tab | undefined, recordingId?: string) {
  // 사이드 패널을 먼저 연다 (사용자 클릭 안에서만 열 수 있음)
  const opened = tab ? chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {}) : Promise.resolve();
  if (recordingId) await chrome.storage.session.set({ openRecording: recordingId });
  await opened;
  window.close();
}

function RecentRow({ rec, tab }: { rec: Recording; tab?: chrome.tabs.Tab }) {
  const thumb = useObjectUrl(rec.thumb);
  const status = { recording: '녹화 중', processing: '정리 중', done: '완료', error: '오류' }[rec.status];
  return (
    <button className="recent" onClick={() => openPanel(tab, rec.id)}>
      {thumb ? <img className="thumb" src={thumb} alt="" /> : <div className="thumb" />}
      <div className="meta">
        <div className="title">{rec.title}</div>
        <div className="muted small">{new Date(rec.createdAt).toLocaleDateString('ko-KR')} · {clock(rec.durationMs)} · {status}</div>
      </div>
    </button>
  );
}

createRoot(document.getElementById('root')!).render(<Popup />);
