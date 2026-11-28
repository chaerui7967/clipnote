import type { Note, Recording, Segment } from './types';

export function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

function subTime(ms: number, sep: ',' | '.'): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const r = t % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(r, 3)}`;
}

export function toSrt(segments: Segment[]): string {
  return segments
    .map((s, i) => `${i + 1}\n${subTime(s.startMs, ',')} --> ${subTime(s.endMs, ',')}\n${s.text}\n`)
    .join('\n');
}

export function toVtt(segments: Segment[]): string {
  return (
    'WEBVTT\n\n' +
    segments.map((s) => `${subTime(s.startMs, '.')} --> ${subTime(s.endMs, '.')}\n${s.text}\n`).join('\n')
  );
}

export function toMarkdown(rec: Pick<Recording, 'title' | 'sourceUrl' | 'createdAt' | 'durationMs'>, note: Note | undefined, segments: Segment[]): string {
  const lines: string[] = [];
  lines.push(`# ${note?.title || rec.title}`, '');
  lines.push(`- 출처: ${rec.sourceUrl}`);
  lines.push(`- 녹화: ${new Date(rec.createdAt).toLocaleString('ko-KR')} · 길이 ${clock(rec.durationMs)}`, '');
  if (note) {
    lines.push('## 요약', '', ...note.summary.map((s) => `- ${s}`), '');
    if (note.chapters.length) {
      lines.push('## 챕터', '');
      for (const c of note.chapters) {
        lines.push(`### [${clock(c.startMs)}] ${c.title}`, '', ...c.points.map((p) => `- ${p}`), '');
      }
    }
    if (note.keyTerms.length) {
      lines.push('## 핵심 용어', '', ...note.keyTerms.map((k) => `- **${k.term}** — ${k.desc}`), '');
    }
    if (note.actionItems.length) {
      lines.push('## 할 일', '', ...note.actionItems.map((a) => `- [ ] ${a}`), '');
    }
  }
  if (segments.length) {
    lines.push('## 전체 스크립트', '', ...segments.map((s) => `**[${clock(s.startMs)}]** ${s.text}  `), '');
  }
  return lines.join('\n');
}

export function safeFilename(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'clipnote';
}
