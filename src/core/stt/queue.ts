import type { AudioChunk } from '../chunker';
import { mergeChunk } from '../merge';
import type { Language, Segment } from '../types';
import type { SttProvider } from './index';
import { SttHttpError } from './openai';

interface Job {
  chunk: AudioChunk;
  index: number;
}

/**
 * 청크를 최대 2개까지 동시에 받아 적고, 결과는 순서대로 병합한다.
 * 실패하면 지수 백오프로 3번까지 다시 시도한다.
 */
export class SttQueue {
  private jobs: Job[] = [];
  private running = 0;
  private nextIndex = 0;
  private nextEmit = 0;
  private results = new Map<number, { chunk: AudioChunk; segments: Segment[] | null }>();
  private merged: Segment[] = [];
  private idleWaiters: (() => void)[] = [];
  private paused = false;
  failedChunks = 0;

  constructor(
    private readonly provider: SttProvider,
    private readonly language: Language,
    private readonly onSegments: (segs: Segment[]) => void,
    private readonly onError: (err: Error) => void,
    private readonly concurrency = provider.concurrency ?? 2,
  ) {}

  get pending(): number {
    return this.jobs.length + this.running;
  }

  push(chunk: AudioChunk): void {
    this.jobs.push({ chunk, index: this.nextIndex++ });
    this.pump();
  }

  setPaused(p: boolean): void {
    this.paused = p;
    if (!p) this.pump();
  }

  /** 남은 작업이 모두 끝날 때까지 기다린다 */
  drain(): Promise<void> {
    this.paused = false;
    this.pump();
    if (this.pending === 0) return Promise.resolve();
    return new Promise((r) => this.idleWaiters.push(r));
  }

  private pump(): void {
    while (!this.paused && this.running < this.concurrency && this.jobs.length) {
      const job = this.jobs.shift()!;
      this.running++;
      this.run(job).finally(() => {
        this.running--;
        this.pump();
        if (this.pending === 0) this.idleWaiters.splice(0).forEach((r) => r());
      });
    }
  }

  private async run(job: Job): Promise<void> {
    let segments: Segment[] | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const prompt = this.merged.slice(-2).map((s) => s.text).join(' ');
        segments = await this.provider.transcribe(job.chunk, { language: this.language, prompt });
        break;
      } catch (e) {
        const err = e as Error;
        const retryable = !(err instanceof SttHttpError) || err.retryable;
        if (!retryable || attempt === 3) {
          this.failedChunks++;
          this.onError(err);
          break;
        }
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
    this.results.set(job.index, { chunk: job.chunk, segments });
    this.emitInOrder();
  }

  private emitInOrder(): void {
    while (this.results.has(this.nextEmit)) {
      const { chunk, segments } = this.results.get(this.nextEmit)!;
      this.results.delete(this.nextEmit);
      this.nextEmit++;
      if (!segments) continue;
      const added = mergeChunk(this.merged, segments, chunk.startMs, chunk.overlapMs);
      if (added.length) {
        this.merged.push(...added);
        this.onSegments(added);
      }
    }
  }
}
