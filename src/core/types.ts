/** 선택 영역. CSS px, 뷰포트 기준. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  /** 영역이 화면 안에 보이는지 (요소 모드에서 스크롤로 사라질 수 있음) */
  visible: boolean;
}

export type SelectMode = 'element' | 'rect';

export interface RecordOptions {
  tabAudio: boolean;
  language: Language;
}

export type Language = 'auto' | 'ko' | 'en' | 'ja';

export interface Segment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface Chapter {
  startMs: number;
  title: string;
  points: string[];
}

export interface Note {
  title: string;
  summary: string[];
  chapters: Chapter[];
  keyTerms: { term: string; desc: string }[];
  actionItems: string[];
}

export type RecordingStatus = 'recording' | 'processing' | 'done' | 'error';

export interface Recording {
  id: string;
  title: string;
  sourceUrl: string;
  createdAt: number;
  durationMs: number;
  width: number;
  height: number;
  sizeBytes: number;
  status: RecordingStatus;
  sttEngine: string;
  language: Language;
  warnings: string[];
  error?: string;
  thumb?: Blob;
}

export type SessionState = 'idle' | 'arming' | 'selecting' | 'recording' | 'paused' | 'finalizing';

export interface Session {
  state: SessionState;
  tabId?: number;
  recordingId?: string;
  startedAt?: number;
}

export type FinalizeStep = 'video' | 'stt' | 'summary';
