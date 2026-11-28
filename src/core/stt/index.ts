import type { AudioChunk } from '../chunker';
import type { ApiKeys, Settings } from '../settings';
import type { Language, Segment } from '../types';
import { BrowserWhisperStt, type WhisperEvents } from './browser-whisper';
import { HostWhisperStt } from './host-whisper';
import { OpenAiStt } from './openai';

export interface SttOptions {
  language: Language;
  /** 앞 청크 마지막 문장. 문맥을 잇는 데 쓴다 */
  prompt?: string;
}

export interface SttProvider {
  readonly id: string;
  readonly label: string;
  /** 동시에 처리할 청크 수 (기본 2) */
  readonly concurrency?: number;
  /** 청크 최대 길이(초). 기본 35 */
  readonly maxChunkSec?: number;
  /** 녹화 시작 때 미리 준비 (모델 내려받기 등) */
  prepare?(): Promise<unknown>;
  dispose?(): void;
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

export function createStt(settings: Settings, keys: ApiKeys, events: WhisperEvents = {}): SttProvider {
  switch (settings.stt.engine) {
    case 'cloud':
      if (!keys.openai) throw new SttUnavailableError('NO_KEY', 'OpenAI API 키가 없어 받아쓰기를 건너뜁니다. 설정에서 키를 넣어 주세요.');
      return new OpenAiStt(keys.openai, settings.stt.cloudModel);
    case 'browser':
      return new BrowserWhisperStt(settings.stt.browserModel, events);
    case 'host':
      return new HostWhisperStt(settings.stt.hostModel);
  }
}
