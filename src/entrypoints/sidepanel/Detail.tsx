import { useEffect, useRef, useState } from 'react';
import { db, deleteRecording, getSegments } from '@/core/db';
import { clock, safeFilename, toMarkdown, toSrt, toVtt } from '@/core/format';
import { deleteVideo, readVideo } from '@/core/opfs';
import { loadKeys, loadSettings } from '@/core/settings';
import { createSummary } from '@/core/summarize';
import type { Note } from '@/core/types';
import { useLive, useObjectUrl } from '@/ui/hooks';

type Tab = 'note' | 'script' | 'video';

export function Detail({ id, onBack }: { id: string; onBack: () => void }) {
  const rec = useLive(() => db.recordings.get(id), [id], undefined);
  const noteRow = useLive(() => db.notes.get(id), [id], undefined);
  const segments = useLive(() => getSegments(id), [id], []);
  const [tab, setTab] = useState<Tab>('note');
  const [video, setVideo] = useState<File>();
  const [toast, setToast] = useState<string>();
  const [busy, setBusy] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoUrl = useObjectUrl(video);

  useEffect(() => {
    if (rec?.status === 'done' || rec?.status === 'error') readVideo(id).then(setVideo).catch(() => setVideo(undefined));
  }, [id, rec?.status]);

  if (!rec) return <div className="empty">녹화를 찾을 수 없습니다. <button className="btn link" onClick={onBack}>목록으로</button></div>;

  const say = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(undefined), 2000);
  };

  const seek = (ms: number) => {
    setTab('video');
    requestAnimationFrame(() => {
      const v = videoRef.current;
      if (!v) return;
      v.currentTime = ms / 1000;
      void v.play().catch(() => {});
    });
  };

  const download = async (blob: Blob, ext: string) => {
    const url = URL.createObjectURL(blob);
    try {
      await chrome.downloads.download({ url, filename: `Clipnote/${safeFilename(noteRow?.note.title || rec.title)}.${ext}`, saveAs: false });
      say(`.${ext} 파일을 저장했어요`);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  };

  const text = (s: string, type: string) => new Blob([s], { type: `${type};charset=utf-8` });

  const regenerate = async () => {
    setBusy(true);
    try {
      const provider = createSummary(await loadSettings(), await loadKeys());
      const note = await provider.summarize({ segments, title: rec.title, url: rec.sourceUrl });
      const settings = await loadSettings();
      await db.notes.put({ recordingId: id, note, model: provider.model, template: settings.summary.template, createdAt: Date.now() });
      say('요약을 다시 만들었어요');
      setTab('note');
    } catch (e) {
      say(`요약 실패: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm('이 녹화와 받아쓰기, 요약을 모두 지울까요? 되돌릴 수 없습니다.')) return;
    await deleteVideo(id);
    await deleteRecording(id);
    onBack();
  };

  const processing = rec.status === 'recording' || rec.status === 'processing';

  return (
    <div className="detail">
      <button className="btn link small" onClick={onBack}>← 목록</button>
      <h2>{noteRow?.note.title || rec.title}</h2>
      <div className="muted small">
        <a href={rec.sourceUrl} target="_blank" rel="noreferrer">{safeHost(rec.sourceUrl)}</a> · {clock(rec.durationMs)} ·{' '}
        {new Date(rec.createdAt).toLocaleString('ko-KR')}
        <br />받아쓰기: {rec.sttEngine}{noteRow && ` · 요약: ${noteRow.model}`}
      </div>
      {processing && <div className="warn">아직 정리 중입니다. 끝나면 자동으로 채워집니다.</div>}
      {rec.error && <div className="error">{rec.error}</div>}
      {rec.warnings.map((w) => <div key={w} className="warn">{w}</div>)}

      <div className="tabs">
        <button className={tab === 'note' ? 'on' : ''} onClick={() => setTab('note')}>요약</button>
        <button className={tab === 'script' ? 'on' : ''} onClick={() => setTab('script')}>전체 스크립트 ({segments.length})</button>
        <button className={tab === 'video' ? 'on' : ''} onClick={() => setTab('video')}>영상</button>
      </div>

      {tab === 'note' && (noteRow ? <NoteView note={noteRow.note} onSeek={seek} /> : (
        <div className="empty small">
          {processing ? '요약을 만드는 중입니다…' : segments.length ? '요약이 없습니다.' : '받아 적은 내용이 없어 요약할 수 없습니다.'}
        </div>
      ))}
      {tab === 'script' && (
        <div className="lines">
          {segments.map((s) => (
            <div key={s.id} className="line">
              <button className="ts mono" onClick={() => seek(s.startMs)}>{clock(s.startMs)}</button>
              <span>{s.text}</span>
            </div>
          ))}
          {!segments.length && <div className="empty small">받아쓰기 결과가 없습니다.</div>}
        </div>
      )}
      {tab === 'video' && (
        videoUrl ? (
          <div>
            <video ref={videoRef} src={videoUrl} controls className="player" />
            <div className="muted small">{rec.width} × {rec.height} · {(rec.sizeBytes / 1048576).toFixed(1)} MB · 브라우저 저장소(OPFS)에 저장됨</div>
          </div>
        ) : <div className="empty small">{processing ? '영상 정리 중…' : '영상 파일을 찾을 수 없습니다.'}</div>
      )}

      <div className="export">
        <button className="btn sm" disabled={!video} onClick={() => video && download(video, 'webm')}>⬇ 영상 .webm</button>
        <button className="btn sm" disabled={!segments.length} onClick={() => download(text(toSrt(segments), 'application/x-subrip'), 'srt')}>⬇ 자막 .srt</button>
        <button className="btn sm" disabled={!segments.length} onClick={() => download(text(toVtt(segments), 'text/vtt'), 'vtt')}>⬇ .vtt</button>
        <button className="btn sm" onClick={() => download(text(toMarkdown(rec, noteRow?.note, segments), 'text/markdown'), 'md')}>⬇ 노트 .md</button>
        <button className="btn sm" disabled={!noteRow} onClick={async () => {
          await navigator.clipboard.writeText(toMarkdown(rec, noteRow?.note, []));
          say('요약을 마크다운으로 복사했어요');
        }}>⧉ 요약 복사</button>
        <button className="btn sm" disabled={busy || processing || !segments.length} onClick={regenerate}>{busy ? '만드는 중…' : '↻ 요약 다시 만들기'}</button>
        <button className="btn sm" disabled={processing} onClick={remove}>삭제</button>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function NoteView({ note, onSeek }: { note: Note; onSeek: (ms: number) => void }) {
  return (
    <div className="note">
      <h3>한눈에 보기</h3>
      <ul>{note.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
      {note.chapters.length > 0 && <h3>챕터</h3>}
      {note.chapters.map((c, i) => (
        <div key={i} className="chap">
          <button className="ts mono" onClick={() => onSeek(c.startMs)}>{clock(c.startMs)}</button> <b>{c.title}</b>
          <ul>{c.points.map((p, j) => <li key={j}>{p}</li>)}</ul>
        </div>
      ))}
      {note.keyTerms.length > 0 && (
        <>
          <h3>핵심 용어</h3>
          <ul>{note.keyTerms.map((k, i) => <li key={i}><b>{k.term}</b> — {k.desc}</li>)}</ul>
        </>
      )}
      {note.actionItems.length > 0 && (
        <>
          <h3>할 일</h3>
          {note.actionItems.map((a, i) => <label key={i} className="todo"><input type="checkbox" /> {a}</label>)}
        </>
      )}
    </div>
  );
}
