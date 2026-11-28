import type { Msg } from './messages';

export const HOST_NAME = 'com.clipnote.host';
export const HOST_PROTOCOL = 1;

export interface HostCli {
  id: 'claude' | 'agy' | 'gemini' | 'codex';
  path: string;
  version: string;
}

export interface HostHello {
  hostVersion: string;
  protocol: number;
  gpu: { cuda: boolean; devices: number; error?: string };
  whisper: { available: boolean; error?: string };
  clis: HostCli[];
}

export type HostRequest =
  | { type: 'hello'; protocol: number }
  | { type: 'detect' }
  | { type: 'stt.load'; model: string; device?: 'auto' | 'cuda' | 'cpu' }
  | { type: 'stt.transcribe'; model: string; language?: string; pcm16: string }
  | { type: 'summarize'; cli: string; prompt: string; schema?: unknown; timeoutSec: number; model?: string }
  | { type: 'cancel'; target: string }
  | { type: 'models.info' }
  | { type: 'models.setDir'; dir: string }
  | { type: 'models.pickDir'; initial?: string }
  | { type: 'models.delete'; folder?: string };

export interface HostModelsInfo {
  dir: string;
  models: { name: string; folder: string; sizeBytes: number }[];
  totalBytes: number;
  loaded: string | null;
}

export type HostResult = { ok: true; [k: string]: unknown } | { ok: false; error: string };

/** 확장 페이지(offscreen, 사이드 패널, 설정)에서 Host에 요청한다. 연결은 배경 스크립트가 들고 있다. */
export async function hostCall<T = Record<string, unknown>>(payload: HostRequest, timeoutMs = 60_000): Promise<T> {
  const res = (await chrome.runtime.sendMessage({ target: 'bg', type: 'HOST_REQUEST', payload, timeoutMs } satisfies Msg)) as HostResult | undefined;
  if (!res) throw new Error('배경 스크립트가 응답하지 않습니다.');
  if (!res.ok) throw new Error(res.error);
  return res as unknown as T;
}

export function friendlyHostError(raw: string): string {
  if (/not found|Specified native messaging host/i.test(raw)) {
    return 'Clipnote Host가 설치되어 있지 않습니다. 설정 화면의 안내대로 설치해 주세요.';
  }
  if (/Access to the specified native messaging host is forbidden/i.test(raw)) {
    return 'Host 설치 때 넣은 확장 ID가 지금 확장과 다릅니다. 설정 화면에 나온 ID로 다시 설치해 주세요.';
  }
  if (/exited|Native host has exited/i.test(raw)) {
    return `Clipnote Host가 종료되었습니다. 로그(%LOCALAPPDATA%\\Clipnote\\host\\host.log)를 확인해 주세요. [${raw}]`;
  }
  return raw;
}

/** Float32(-1~1) → 16bit PCM → base64 */
export function pcm16Base64(samples: Float32Array): string {
  const buf = new Uint8Array(samples.length * 2);
  const view = new DataView(buf.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < buf.length; i += step) bin += String.fromCharCode(...buf.subarray(i, i + step));
  return btoa(bin);
}
