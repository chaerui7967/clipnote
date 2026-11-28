import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { clock } from '../format';
import { hostCall } from '../host';
import type { ApiKeys, Settings } from '../settings';
import type { Note, Segment } from '../types';

export const NoteSchema = z.object({
  title: z.string().describe('노트 제목'),
  summary: z.array(z.string()).describe('전체 내용을 3~5줄로 요약한 문장들'),
  chapters: z
    .array(
      z.object({
        startMs: z.number().describe('챕터가 시작하는 시각(밀리초). 스크립트의 [mm:ss] 표시를 기준으로 한다'),
        title: z.string(),
        points: z.array(z.string()).describe('이 챕터의 요점 1~4개'),
      }),
    )
    .describe('시간 순서대로 나눈 챕터'),
  keyTerms: z.array(z.object({ term: z.string(), desc: z.string() })).describe('핵심 용어와 짧은 설명. 없으면 빈 배열'),
  actionItems: z.array(z.string()).describe('과제, 할 일, 후속 조치. 없으면 빈 배열'),
});

const TEMPLATES: Record<Exclude<Settings['summary']['template'], 'custom'>, string> = {
  lecture: '강의 노트로 정리하세요. 개념 설명과 예시를 챕터 요점에 담고, 과제나 예습할 것은 할 일에 넣으세요.',
  meeting: '회의록으로 정리하세요. 결정된 사항은 요약에, 담당자와 기한이 있는 일은 할 일에 넣으세요.',
  brief: '짧게 정리하세요. 요약은 3줄, 챕터는 꼭 필요한 만큼만 만드세요.',
};

export interface SummaryInput {
  segments: Segment[];
  title: string;
  url: string;
}

export interface SummaryProvider {
  readonly label: string;
  readonly model: string;
  summarize(input: SummaryInput, signal?: AbortSignal): Promise<Note>;
}

export class SummaryUnavailableError extends Error {
  constructor(
    public readonly code: 'NO_KEY' | 'NOT_IMPLEMENTED',
    message: string,
  ) {
    super(message);
  }
}

export function buildPrompt(input: SummaryInput, settings: Settings['summary']): { system: string; user: string } {
  const instruction = settings.template === 'custom' && settings.customPrompt.trim()
    ? settings.customPrompt.trim()
    : TEMPLATES[settings.template === 'custom' ? 'lecture' : settings.template];
  const transcript = input.segments.map((s) => `[${clock(s.startMs)}] ${s.text}`).join('\n');
  return {
    system:
      '당신은 영상 받아쓰기를 읽고 노트를 만드는 도우미입니다. 스크립트에 없는 내용은 지어내지 말고, ' +
      '스크립트와 같은 언어로 쓰세요. 받아쓰기 오류로 보이는 단어는 문맥에 맞게 바로잡아도 됩니다. ' +
      '챕터의 startMs는 스크립트의 [mm:ss] 표시를 밀리초로 바꾼 값입니다.',
    user:
      `${instruction}\n\n영상 제목: ${input.title}\n출처: ${input.url}\n\n<transcript>\n${transcript}\n</transcript>`,
  };
}

/** Claude API. 확장 안에서 사용자의 API 키로 직접 호출한다. */
export class ClaudeSummary implements SummaryProvider {
  readonly label: string;
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly settings: Settings['summary'],
  ) {
    this.client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
    this.label = `Claude API (${settings.model})`;
  }

  get model(): string {
    return this.settings.model;
  }

  async summarize(input: SummaryInput, signal?: AbortSignal): Promise<Note> {
    const { system, user } = buildPrompt(input, this.settings);
    const response = await this.client.beta.messages.parse(
      {
        model: this.settings.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: this.settings.effort, format: betaZodOutputFormat(NoteSchema) },
        system,
        messages: [{ role: 'user', content: user }],
      },
      { signal },
    );
    if (response.stop_reason === 'refusal') {
      throw new Error(`요약 요청이 거절되었습니다${response.stop_details?.explanation ? `: ${response.stop_details.explanation}` : ''}`);
    }
    if (response.stop_reason === 'max_tokens') throw new Error('요약이 너무 길어 중간에 잘렸습니다.');
    if (!response.parsed_output) throw new Error('요약 결과를 읽지 못했습니다.');
    return response.parsed_output;
  }
}

/** 노트 JSON 스키마 (CLI에 넘길 형식) */
function noteJsonSchema(): Record<string, unknown> {
  const s = z.toJSONSchema(NoteSchema) as Record<string, unknown>;
  delete s.$schema;
  return s;
}

const CLI_NAMES = { claude: 'Claude Code CLI', agy: 'Antigravity CLI', gemini: 'Gemini CLI', codex: 'Codex CLI' } as const;

/** Clipnote Host가 내 PC의 claude / gemini / codex 명령으로 요약한다 (API 키 없이 내 구독 사용) */
export class CliSummary implements SummaryProvider {
  readonly label: string;
  model: string;
  private readonly cliModel: string;

  constructor(private readonly settings: Settings['summary']) {
    this.cliModel = settings.cliModels?.[settings.cli]?.trim() ?? '';
    this.model = `${CLI_NAMES[settings.cli]} · ${this.cliModel || '기본 모델'}`;
    this.label = `${CLI_NAMES[settings.cli]} (${this.cliModel || '기본 모델'})`;
  }

  async summarize(input: SummaryInput): Promise<Note> {
    const { system, user } = buildPrompt(input, this.settings);
    const schema = noteJsonSchema();
    const prompt =
      `${system}

${user}

` +
      `결과는 아래 JSON 스키마를 따르는 JSON 객체 하나로만 답하세요. 다른 설명은 쓰지 마세요.
${JSON.stringify(schema)}`;
    const timeoutSec = this.settings.cliTimeoutSec || 300;
    let lastErr = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await hostCall<{ data: unknown; raw: string | null; model?: string | null }>(
        {
          type: 'summarize',
          cli: this.settings.cli,
          prompt: attempt ? `${prompt}

반드시 JSON 객체만 출력하세요.` : prompt,
          schema,
          timeoutSec,
          model: this.cliModel || undefined,
        },
        (timeoutSec + 30) * 1000,
      );
      // CLI가 알려 준 실제 모델 이름을 기록한다 (기본 모델일 때 무엇이 쓰였는지 보이게)
      if (r.model) this.model = `${CLI_NAMES[this.settings.cli]} · ${r.model}`;
      const parsed = NoteSchema.safeParse(r.data);
      if (parsed.success) return parsed.data;
      lastErr = r.raw ? `JSON이 아닌 답이 왔습니다: ${r.raw.slice(0, 200)}` : parsed.error.message.slice(0, 300);
    }
    throw new Error(`요약 형식이 맞지 않습니다. ${lastErr}`);
  }
}

export function createSummary(settings: Settings, keys: ApiKeys): SummaryProvider {
  if (settings.summary.engine === 'cli') return new CliSummary(settings.summary);
  if (!keys.anthropic) {
    throw new SummaryUnavailableError('NO_KEY', 'Anthropic API 키가 없어 요약을 건너뜁니다. 설정에서 키를 넣어 주세요.');
  }
  return new ClaudeSummary(keys.anthropic, settings.summary);
}
