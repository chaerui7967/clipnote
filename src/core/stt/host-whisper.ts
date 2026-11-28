import type { AudioChunk } from '../chunker';
import { hostCall, pcm16Base64 } from '../host';
import type { HostWhisperModel } from '../settings';
import type { Segment } from '../types';
import type { SttOptions, SttProvider } from './index';

/** Clipnote Host(크롬 밖 Python)가 그래픽카드로 faster-whisper를 돌린다 */
export class HostWhisperStt implements SttProvider {
  readonly id = 'host-whisper';
  readonly label: string;
  readonly concurrency = 1;

  constructor(private readonly model: HostWhisperModel) {
    this.label = `로컬 Host Whisper (${model})`;
  }

  /** 첫 사용이면 모델을 내려받으므로 넉넉히 기다린다 */
  async prepare(): Promise<'webgpu' | 'wasm' | string> {
    const r = await hostCall<{ device: string }>({ type: 'stt.load', model: this.model }, 30 * 60_000);
    return r.device === 'cuda' ? 'webgpu' : 'wasm';
  }

  async transcribe(chunk: AudioChunk, opts: SttOptions): Promise<Segment[]> {
    const r = await hostCall<{ segments: { start: number; end: number; text: string }[] }>(
      {
        type: 'stt.transcribe',
        model: this.model,
        language: opts.language === 'auto' ? undefined : opts.language,
        pcm16: pcm16Base64(chunk.samples),
      },
      30 * 60_000,
    );
    return r.segments.map((s) => ({ startMs: s.start * 1000, endMs: s.end * 1000, text: s.text }));
  }
}
