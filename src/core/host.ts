import type { Msg } from './messages';

export const HOST_NAME = 'com.clipnote.host';
export const HOST_PROTOCOL = 1;
/** 이 확장이 필요로 하는 최소 Host 버전. Host 코드를 바꾸면 host/clipnote_host.py의 HOST_VERSION과 함께 올린다 */
export const MIN_HOST_VERSION = '0.2.0';

/** a < b 이면 음수 */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export interface HostCli {
  id: 'claude' | 'agy' | 'codex';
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
  | { type: 'update'; ref: string }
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

/** Host는 설치돼 있지만 이 확장 ID가 등록되지 않은 경우 (다른 폴더에서 불러왔거나 스토어 버전) */
export const HOST_NOT_REGISTERED = 'Host는 이 PC에 설치되어 있지만, 이 확장은 아직 등록되지 않았습니다.';

/** Host가 이 PC에 없을 때만 이 문구를 쓴다. 이때만 설치를 안내한다. */
export const HOST_NOT_INSTALLED = 'Clipnote Host가 이 PC에 설치되어 있지 않습니다.';

export function friendlyHostError(raw: string): string {
  // 순서 중요: "미등록(forbidden)" 문구에도 "specified native messaging host"가 들어 있다
  if (/forbidden/i.test(raw)) return HOST_NOT_REGISTERED;
  if (/host not found/i.test(raw)) return HOST_NOT_INSTALLED;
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
