import Dexie, { type EntityTable } from 'dexie';
import type { Note, Recording, Segment } from './types';

export interface SegmentRow extends Segment {
  id?: number;
  recordingId: string;
}

export interface NoteRow {
  recordingId: string;
  note: Note;
  model: string;
  template: string;
  createdAt: number;
}

export interface KvRow {
  key: string;
  value: unknown;
}

export const db = new Dexie('clipnote') as Dexie & {
  recordings: EntityTable<Recording, 'id'>;
  segments: EntityTable<SegmentRow, 'id'>;
  notes: EntityTable<NoteRow, 'recordingId'>;
  kv: EntityTable<KvRow, 'key'>;
};

db.version(1).stores({
  recordings: 'id, createdAt',
  segments: '++id, recordingId, [recordingId+startMs]',
  notes: 'recordingId',
});
// v2: 저장 폴더 핸들 같은 작은 값 보관 (폴더 핸들은 chrome.storage에 못 넣어서 IndexedDB에 둔다)
db.version(2).stores({ kv: 'key' });

export async function getSegments(recordingId: string): Promise<SegmentRow[]> {
  return db.segments
    .where('[recordingId+startMs]')
    .between([recordingId, Dexie.minKey], [recordingId, Dexie.maxKey])
    .toArray();
}

export async function deleteRecording(id: string): Promise<void> {
  await db.transaction('rw', db.recordings, db.segments, db.notes, async () => {
    await db.segments.where('recordingId').equals(id).delete();
    await db.notes.delete(id);
    await db.recordings.delete(id);
  });
}

/**
 * 녹화·정리 도중 확장이 새로고침되거나 꺼지면 상태가 '녹화 중'으로 남는다.
 * 지금 진행 중인 녹화(activeId)가 아닌 것은 '오류'로 바꿔서 보고 지울 수 있게 한다.
 */
export async function markInterrupted(activeId?: string): Promise<number> {
  const stale = await db.recordings
    .filter((r) => (r.status === 'recording' || r.status === 'processing') && r.id !== activeId)
    .toArray();
  for (const r of stale) {
    await db.recordings.update(r.id, {
      status: 'error',
      error: '녹화가 중간에 끊겼습니다 (확장 새로고침 또는 오류). 저장된 부분까지만 남아 있을 수 있습니다.',
    });
  }
  return stale.length;
}
