import type { AudioChunk } from '../chunker';
import { BROWSER_MODELS, type BrowserWhisperModel } from '../settings';
import type { Segment } from '../types';
import type { SttOptions, SttProvider } from './index';
import type { WorkerIn, WorkerOut } from './whisper-protocol';

export interface WhisperEvents {
  onProgress?: (percent: number, loaded: number, total: number) => void;
  onStatus?: (message: string) => void;
}

/** Whisper 워커와 주고받는 부분. 설정 화면(미리 받기)과 녹화 페이지가 같이 쓴다. */
export class WhisperClient {
  private worker: Worker;
  private ready: Promise<'webgpu' | 'wasm'> | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (c: Extract<WorkerOut, { type: 'result' }>['chunks']) => void; reject: (e: Error) => void }>();
  private loadWaiter: { resolve: (d: 'webgpu' | 'wasm') => void; reject: (e: Error) => void } | null = null;

  constructor(
    private readonly model: BrowserWhisperModel,
    private readonly events: WhisperEvents = {},
  ) {
    this.worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerOut>) => this.onMessage(ev.data);
    this.worker.onerror = (ev) => {
      const err = new Error(`Whisper 워커 오류: ${ev.message || '알 수 없음'}`);
      this.loadWaiter?.reject(err);
      this.pending.forEach((p) => p.reject(err));
      this.pending.clear();
    };
  }

  private send(m: WorkerIn, transfer: Transferable[] = []): void {
    this.worker.postMessage(m, transfer);
  }

  private onMessage(m: WorkerOut): void {
    switch (m.type) {
      case 'progress':
        this.events.onProgress?.(m.percent, m.loaded, m.total);
        break;
      case 'status':
        this.events.onStatus?.(m.message);
        break;
      case 'ready':
        this.loadWaiter?.resolve(m.device);
        this.loadWaiter = null;
        break;
      case 'result':
        this.pending.get(m.id)?.resolve(m.chunks);
        this.pending.delete(m.id);
        break;
      case 'error':
        if (m.id !== undefined) {
          this.pending.get(m.id)?.reject(new Error(m.message));
          this.pending.delete(m.id);
        } else {
          this.loadWaiter?.reject(new Error(m.message));
          this.loadWaiter = null;
          this.ready = null;
        }
        break;
    }
  }

  /** 모델을 받고(처음 한 번) 불러온다. 이미 불렀으면 바로 끝난다. */
  load(): Promise<'webgpu' | 'wasm'> {
    this.ready ??= new Promise((resolve, reject) => {
      this.loadWaiter = { resolve, reject };
      this.send({ type: 'load', model: this.model });
    });
    return this.ready;
  }

  async run(samples: Float32Array, language?: string): Promise<{ start: number; end: number; text: string }[]> {
    await this.load();
    const id = this.nextId++;
    const copy = samples.slice(); // 워커로 넘기면 원본을 못 쓰게 되므로 복사본을 보낸다
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ type: 'run', id, samples: copy, language }, [copy.buffer]);
    });
  }

  dispose(): void {
    this.worker.terminate();
  }
}

function rms(x: Float32Array): number {
  let s = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] ?? 0;
    s += v * v;
  }
  return Math.sqrt(s / Math.max(1, x.length));
}

/** 브라우저 안에서 Whisper를 돌리는 무료 받아쓰기 */
export class BrowserWhisperStt implements SttProvider {
  readonly id = 'browser-whisper';
  readonly label: string;
  /** 내 컴퓨터 자원을 쓰므로 한 번에 하나씩 */
  readonly concurrency = 1;
  /** Whisper는 한 번에 30초까지 본다 */
  readonly maxChunkSec = 29;
  private readonly client: WhisperClient;

  constructor(model: BrowserWhisperModel, events: WhisperEvents = {}) {
    this.label = `브라우저 로컬 Whisper (${BROWSER_MODELS[model].label})`;
    this.client = new WhisperClient(model, events);
  }

  prepare(): Promise<'webgpu' | 'wasm'> {
    return this.client.load();
  }

  async transcribe(chunk: AudioChunk, opts: SttOptions): Promise<Segment[]> {
    // 거의 무음인 구간은 건너뛴다 (Whisper는 무음에서 엉뚱한 문장을 지어내는 경향이 있다)
    if (rms(chunk.samples) < 0.003) return [];
    const chunks = await this.client.run(chunk.samples, opts.language === 'auto' ? undefined : opts.language);
    return chunks.map((c) => ({ startMs: c.start * 1000, endMs: c.end * 1000, text: c.text }));
  }

  dispose(): void {
    this.client.dispose();
  }
}
