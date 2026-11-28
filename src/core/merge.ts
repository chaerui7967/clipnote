import type { Segment } from './types';

function normalize(s: string): string {
  return s.replace(/[\s.,!?·…"'“”‘’]/g, '').toLowerCase();
}

/** 두 문장이 거의 같은지 (겹침 구간에서 같은 말을 두 번 받아 적은 경우) */
export function similar(a: string, b: string): boolean {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  // 문자 bigram Dice 계수
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const gx = grams(x);
  const gy = grams(y);
  let inter = 0;
  for (const [g, n] of gx) inter += Math.min(n, gy.get(g) ?? 0);
  const total = Math.max(1, x.length - 1 + (y.length - 1));
  return (2 * inter) / total >= 0.8;
}

/**
 * 청크 하나의 결과(청크 기준 시각)를 녹화 기준 시각으로 바꾸고, 겹침 구간 중복을 뺀다.
 * - 가운데가 겹침 구간 안에 있는 세그먼트는 앞 청크가 이미 받아 적었으므로 버린다.
 * - 겹침에 걸친 세그먼트가 직전 세그먼트와 거의 같은 말이면 버린다.
 */
export function mergeChunk(
  previous: Segment[],
  chunkSegments: Segment[],
  chunkStartMs: number,
  overlapMs: number,
): Segment[] {
  const last = previous[previous.length - 1];
  const boundary = chunkStartMs + overlapMs;
  const out: Segment[] = [];
  for (const s of chunkSegments) {
    const text = s.text.trim();
    if (!text) continue;
    const startMs = Math.round(chunkStartMs + s.startMs);
    const endMs = Math.round(chunkStartMs + s.endMs);
    const mid = (startMs + endMs) / 2;
    if (overlapMs > 0 && mid < boundary) continue;
    if (last && startMs < boundary && similar(last.text, text)) continue;
    const prevEnd = out.at(-1)?.endMs ?? last?.endMs ?? 0;
    out.push({ startMs: Math.max(startMs, prevEnd), endMs: Math.max(endMs, prevEnd), text });
  }
  return out;
}
