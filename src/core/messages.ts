import type { ApiKeys, Settings } from './settings';
import type { CropRect, FinalizeStep, RecordOptions, Segment, SelectMode, SessionState } from './types';

/**
 * 모든 런타임 메시지. `target`으로 받을 곳을 정한다.
 * chrome.runtime.sendMessage는 모든 확장 페이지(배경, offscreen, 사이드 패널)에 가므로
 * 각 컨텍스트는 자기 target만 처리한다. 콘텐츠 스크립트로는 chrome.tabs.sendMessage로 보낸다.
 */
export type Msg =
  // 팝업·단축키·사이드 패널 → 배경
  | { target: 'bg'; type: 'SESSION_ARM'; tabId: number }
  | { target: 'bg'; type: 'REC_CONTROL'; action: 'pause' | 'resume' | 'stop' }
  | { target: 'bg'; type: 'GET_SESSION' }
  | { target: 'bg'; type: 'HOST_REQUEST'; payload: import('./host').HostRequest; timeoutMs: number }
  | { target: 'bg'; type: 'HOST_RECONNECT' }
  // 콘텐츠 → 배경
  | { target: 'bg'; type: 'SELECT_CONFIRM'; mode: SelectMode; rect: CropRect; options: RecordOptions }
  | { target: 'bg'; type: 'SELECT_CANCEL' }
  // 콘텐츠 → offscreen (직접)
  | { target: 'offscreen'; type: 'CROP_UPDATE'; rect: CropRect }
  // 배경 → offscreen
  | { target: 'offscreen'; type: 'OFF_ACQUIRE'; streamId: string }
  | { target: 'offscreen'; type: 'OFF_RELEASE' }
  | {
      target: 'offscreen';
      type: 'OFF_START';
      recordingId: string;
      rect: CropRect;
      options: RecordOptions;
      meta: { title: string; url: string };
      /** offscreen 문서는 chrome.storage를 쓸 수 없으므로 배경이 읽어서 넘긴다 */
      settings: Settings;
      keys: ApiKeys;
    }
  | { target: 'offscreen'; type: 'OFF_CONTROL'; action: 'pause' | 'resume' | 'stop' }
  // offscreen → 배경·사이드 패널 (방송)
  | { target: 'broadcast'; type: 'REC_TICK'; elapsedMs: number; sizeBytes: number; audioLevel: number; paused: boolean }
  | { target: 'broadcast'; type: 'STT_SEGMENT'; recordingId: string; segments: Segment[] }
  | { target: 'broadcast'; type: 'FINALIZE_PROGRESS'; recordingId: string; step: FinalizeStep; done: boolean; detail?: string }
  | { target: 'broadcast'; type: 'SESSION_DONE'; recordingId: string }
  | { target: 'broadcast'; type: 'SESSION_ERROR'; code: string; message: string; recordingId?: string }
  | { target: 'broadcast'; type: 'WARN'; code: 'BLACK_FRAME' | 'STT_FAILED' | 'NO_STT_KEY' | 'NO_SUMMARY_KEY' | 'OFFSCREEN_RECT'; message: string }
  | { target: 'broadcast'; type: 'LOG'; line: string }
  | { target: 'broadcast'; type: 'HOST_EVENT'; message: string }
  | { target: 'broadcast'; type: 'MODEL_PROGRESS'; percent: number; label: string; done: boolean }
  | { target: 'broadcast'; type: 'SESSION_STATE'; state: SessionState; recordingId?: string };

/** 배경 → 콘텐츠 스크립트 */
export type ContentMsg =
  | { type: 'SELECT_START' }
  | { type: 'REC_STARTED' }
  | { type: 'REC_TICK'; elapsedMs: number; sizeBytes: number; audioLevel: number; paused: boolean }
  | { type: 'WARN'; message: string }
  | { type: 'TEARDOWN' };

export function send<T = unknown>(msg: Msg): Promise<T> {
  return chrome.runtime.sendMessage(msg) as Promise<T>;
}

/** 받는 쪽이 없어서 생기는 오류는 무시하고 보낸다 (방송용). */
export function broadcast(msg: Extract<Msg, { target: 'broadcast' }>): void {
  chrome.runtime.sendMessage(msg).catch(() => {});
}
