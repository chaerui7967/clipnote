import type { AudioChunk } from '../chunker';
import type { SttCloudModel } from '../settings';
import type { Segment } from '../types';
import { encodeWav } from '../wav';
import type { SttOptions, SttProvider } from './index';

interface VerboseJson {
  text: string;
  segments?: { start: number; end: number; text: string }[];
}

export class SttHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
  get retryable(): boolean {
    return this.status === 408 || this.status === 409 || this.status === 429 || this.status >= 500;
  }
}

/** OpenAI /v1/audio/transcriptions. whisper-1만 문장별 타임스탬프를 준다. */
export class OpenAiStt implements SttProvider {
  readonly id = 'cloud-openai';
  readonly label: string;

  constructor(
    private readonly apiKey: string,
    private readonly model: SttCloudModel,
  ) {
    this.label = `클라우드 API (OpenAI ${model})`;
  }

  async transcribe(chunk: AudioChunk, opts: SttOptions): Promise<Segment[]> {
    const form = new FormData();
    form.append('file', encodeWav(chunk.samples, chunk.sampleRate), 'chunk.wav');
    form.append('model', this.model);
    const verbose = this.model === 'whisper-1';
    form.append('response_format', verbose ? 'verbose_json' : 'json');
    if (opts.language !== 'auto') form.append('language', opts.language);
    if (opts.prompt) form.append('prompt', opts.prompt.slice(-200));

    let res: Response;
    try {
      res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
      });
    } catch (e) {
      throw new Error(
        `OpenAI에 연결하지 못했습니다. 설정에서 키를 저장할 때 나온 권한 요청을 허용했는지, 인터넷 연결을 확인해 주세요. (${(e as Error).message})`,
      );
    }
    if (!res.ok) {
      let detail = res.statusText;
      try {
        detail = ((await res.json()) as { error?: { message?: string } }).error?.message ?? detail;
      } catch {
        /* 본문 없음 */
      }
      throw new SttHttpError(res.status, `OpenAI STT ${res.status}: ${detail}`);
    }
    const data = (await res.json()) as VerboseJson;
    const durMs = (chunk.samples.length / chunk.sampleRate) * 1000;
    if (verbose && data.segments?.length) {
      return data.segments.map((s) => ({ startMs: s.start * 1000, endMs: s.end * 1000, text: s.text }));
    }
    // 타임스탬프가 없는 모델: 겹침 뒤부터 청크 끝까지를 한 덩어리로
    return data.text.trim() ? [{ startMs: chunk.overlapMs, endMs: durMs, text: data.text }] : [];
  }
}
