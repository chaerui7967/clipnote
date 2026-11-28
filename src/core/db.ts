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

export const db = new Dexie('clipnote') as Dexie & {
  recordings: EntityTable<Recording, 'id'>;
  segments: EntityTable<SegmentRow, 'id'>;
  notes: EntityTable<NoteRow, 'recordingId'>;
};

db.version(1).stores({
  recordings: 'id, createdAt',
  segments: '++id, recordingId, [recordingId+startMs]',
  notes: 'recordingId',
});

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
