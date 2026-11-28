import type { Language } from './types';

export type SttEngine = 'cloud' | 'browser' | 'host';
export type SttCloudModel = 'whisper-1' | 'gpt-4o-mini-transcribe' | 'gpt-4o-transcribe';
export type BrowserWhisperModel = 'base' | 'small' | 'large-v3-turbo';
export type HostWhisperModel = 'small' | 'medium' | 'large-v3-turbo' | 'large-v3';

export const HOST_MODELS: Record<HostWhisperModel, string> = {
  small: 'small · 약 500MB · 빠름',
  medium: 'medium · 약 1.5GB',
  'large-v3-turbo': 'large-v3-turbo · 약 1.6GB · 빠르고 정확 (추천)',
  'large-v3': 'large-v3 · 약 3GB · 가장 정확, 느림',
};

export const BROWSER_MODELS: Record<BrowserWhisperModel, { label: string; size: string; note: string }> = {
  base: { label: 'base', size: '약 150MB', note: '빠름, 한국어 정확도 낮음' },
  small: { label: 'small', size: '약 500MB', note: '속도와 정확도 균형 (추천)' },
  'large-v3-turbo': { label: 'large-v3-turbo', size: '약 1.3GB', note: '가장 정확, 그래픽카드 필요' },
};
export type SummaryEngine = 'cloud' | 'cli';
export type SummaryTemplate = 'lecture' | 'meeting' | 'brief' | 'custom';
export type Effort = 'low' | 'medium' | 'high';

export interface Settings {
  stt: {
    engine: SttEngine;
    cloudModel: SttCloudModel;
    browserModel: BrowserWhisperModel;
    hostModel: HostWhisperModel;
    language: Language;
  };
  summary: {
    engine: SummaryEngine;
    model: string;
    effort: Effort;
    template: SummaryTemplate;
    customPrompt: string;
    cli: 'claude' | 'gemini' | 'codex';
    cliTimeoutSec: number;
  };
  video: {
    maxHeight: 0 | 1080 | 720; // 0 = 원본
    bitsPerSecond: number;
  };
}

export interface ApiKeys {
  openai?: string;
  anthropic?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  // 기본은 무료인 브라우저 로컬 Whisper
  stt: { engine: 'browser', cloudModel: 'whisper-1', browserModel: 'small', hostModel: 'large-v3-turbo', language: 'ko' },
  summary: {
    engine: 'cloud',
    model: 'claude-opus-5-5',
    effort: 'medium',
    template: 'lecture',
    customPrompt: '',
    cli: 'claude',
    cliTimeoutSec: 300,
  },
  video: { maxHeight: 0, bitsPerSecond: 6_000_000 },
};

const SETTINGS_KEY = 'settings';
const KEYS_KEY = 'apiKeys';

export async function loadSettings(): Promise<Settings> {
  const raw = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<Settings> | undefined;
  return {
    stt: { ...DEFAULT_SETTINGS.stt, ...raw?.stt },
    summary: { ...DEFAULT_SETTINGS.summary, ...raw?.summary },
    video: { ...DEFAULT_SETTINGS.video, ...raw?.video },
  };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: s });
}

/** API 키는 chrome.storage.local에만 둔다. 콘텐츠 스크립트에서는 읽지 않는다. */
export async function loadKeys(): Promise<ApiKeys> {
  return ((await chrome.storage.local.get(KEYS_KEY))[KEYS_KEY] as ApiKeys | undefined) ?? {};
}

export async function saveKeys(k: ApiKeys): Promise<void> {
  await chrome.storage.local.set({ [KEYS_KEY]: k });
}

export const ORIGINS = {
  openai: 'https://api.openai.com/*',
  anthropic: 'https://api.anthropic.com/*',
} as const;
