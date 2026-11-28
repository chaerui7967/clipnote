import type { AudioChunk } from '../chunker';
import type { ApiKeys, Settings } from '../settings';
import type { Language, Segment } from '../types';
import { OpenAiStt } from './openai';

export interface SttOptions {
  language: Language;
  /** 앞 청크 마지막 문장. 문맥을 잇는 데 쓴다 */
  prompt?: string;
}

export interface SttProvider {
  readonly id: string;
  readonly label: string;
  /** 반환하는 세그먼트 시각은 청크 시작 기준 */
  transcribe(chunk: AudioChunk, opts: SttOptions): Promise<Segment[]>;
}

export class SttUnavailableError extends Error {
  constructor(
    public readonly code: 'NO_KEY' | 'NOT_IMPLEMENTED',
    message: string,
  ) {
    super(message);
  }
}

export function createStt(settings: Settings, keys: ApiKeys): SttProvider {
  switch (settings.stt.engine) {
    case 'cloud':
      if (!keys.openai) throw new SttUnavailableError('NO_KEY', 'OpenAI API 키가 없어 받아쓰기를 건너뜁니다. 설정에서 키를 넣어 주세요.');
      return new OpenAiStt(keys.openai, settings.stt.cloudModel);
    case 'browser':
      throw new SttUnavailableError('NOT_IMPLEMENTED', '브라우저 로컬 Whisper는 아직 준비 중입니다 (M2).');
    case 'host':
      throw new SttUnavailableError('NOT_IMPLEMENTED', '로컬 Host Whisper는 아직 준비 중입니다 (M2).');
  }
}
