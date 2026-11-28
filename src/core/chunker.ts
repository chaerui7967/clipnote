export interface AudioChunk {
  /** 16kHz mono */
  samples: Float32Array;
  sampleRate: number;
  /** 녹화 시작 기준 이 청크의 시작 시각 */
  startMs: number;
  /** 앞 청크와 겹치는 길이. 이 구간은 앞 청크가 이미 받아 적었다 */
  overlapMs: number;
}

export interface ChunkerOptions {
  sampleRate?: number;
  minSec?: number;
  maxSec?: number;
  overlapSec?: number;
  silenceRms?: number;
  silenceSec?: number;
}

/**
 * 오디오를 25~35초 사이 무음 지점에서 자른다. 무음이 없으면 그 구간에서 가장 조용한 곳에서 자른다.
 * 다음 청크는 앞 청크 끝 1초를 겹쳐서 시작해, 경계에서 말이 잘리지 않게 한다.
 */
export class Chunker {
  private readonly sr: number;
  private readonly min: number;
  private readonly max: number;
  private readonly overlap: number;
  private readonly silenceRms: number;
  private readonly silenceFrames: number;
  private readonly frame: number;

  private buf: Float32Array;
  private len = 0;
  /** buf[0]의 녹화 기준 시각 (샘플 단위) */
  private bufStart = 0;
  private carried = 0;

  constructor(private readonly onChunk: (c: AudioChunk) => void, opts: ChunkerOptions = {}) {
    this.sr = opts.sampleRate ?? 16000;
    this.min = Math.round((opts.minSec ?? 25) * this.sr);
    this.max = Math.round((opts.maxSec ?? 35) * this.sr);
    this.overlap = Math.round((opts.overlapSec ?? 1) * this.sr);
    this.silenceRms = opts.silenceRms ?? 0.01;
    this.frame = Math.round(0.02 * this.sr);
    this.silenceFrames = Math.max(1, Math.round((opts.silenceSec ?? 0.3) / 0.02));
    this.buf = new Float32Array(this.max + this.sr * 2);
  }

  push(samples: Float32Array): void {
    let off = 0;
    while (off < samples.length) {
      const n = Math.min(samples.length - off, this.buf.length - this.len);
      this.buf.set(samples.subarray(off, off + n), this.len);
      this.len += n;
      off += n;
      this.maybeCut();
    }
  }

  /** 녹화 종료 시 남은 부분을 내보낸다. 새로 들어온 소리가 0.5초 미만이면 버린다. */
  flush(): void {
    if (this.len - this.carried >= this.sr * 0.5) this.emit(this.len);
    this.len = 0;
    this.carried = 0;
  }

  private maybeCut(): void {
    if (this.len < this.min) return;
    const cut = this.findSilence();
    if (cut !== null) this.emit(cut);
    else if (this.len >= this.max) this.emit(this.quietest());
  }

  private rms(start: number): number {
    let s = 0;
    for (let i = start; i < start + this.frame; i++) {
      const v = this.buf[i] ?? 0;
      s += v * v;
    }
    return Math.sqrt(s / this.frame);
  }

  /** min 이후에서 무음이 silenceSec 이상 이어지는 첫 지점의 가운데 */
  private findSilence(): number | null {
    let run = 0;
    for (let p = this.min; p + this.frame <= Math.min(this.len, this.max); p += this.frame) {
      if (this.rms(p) < this.silenceRms) {
        run++;
        if (run >= this.silenceFrames) return p - Math.floor(((run - 1) * this.frame) / 2);
      } else run = 0;
    }
    return null;
  }

  private quietest(): number {
    let best = this.max;
    let bestRms = Infinity;
    for (let p = this.min; p + this.frame <= this.max; p += this.frame) {
      const r = this.rms(p);
      if (r < bestRms) {
        bestRms = r;
        best = p;
      }
    }
    return best;
  }

  private emit(cut: number): void {
    const samples = this.buf.slice(0, cut);
    this.onChunk({
      samples,
      sampleRate: this.sr,
      startMs: Math.round((this.bufStart / this.sr) * 1000),
      overlapMs: Math.round((this.carried / this.sr) * 1000),
    });
    // 끝 1초를 다음 청크 앞에 남긴다
    const keep = Math.min(this.overlap, cut);
    const tailStart = cut - keep;
    this.buf.copyWithin(0, tailStart, this.len);
    this.len -= tailStart;
    this.bufStart += tailStart;
    this.carried = keep;
  }
}
