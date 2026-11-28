import fixWebmDuration from 'fix-webm-duration';
import { Chunker } from '@/core/chunker';
import { outputSize, toFrameRect } from '@/core/crop';
import { db, getSegments } from '@/core/db';
import { broadcast, type Msg } from '@/core/messages';
import { openVideoWriter, readVideo, replaceVideo } from '@/core/opfs';
import type { ApiKeys, Settings } from '@/core/settings';
import { createStt, SttUnavailableError } from '@/core/stt';
import { SttQueue } from '@/core/stt/queue';
import { createSummary, SummaryUnavailableError } from '@/core/summarize';
import type { CropRect, RecordOptions, Recording } from '@/core/types';

let stream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;
let tabSource: MediaStreamAudioSourceNode | null = null;
let recorder: Recorder | null = null;
let workletLoaded = false;

chrome.runtime.onMessage.addListener((raw, _sender, sendResponse) => {
  const msg = raw as Msg;
  if (msg.target !== 'offscreen') return false;
  handle(msg)
    .then((r) => sendResponse(r ?? { ok: true }))
    .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
  return true;
});

async function handle(msg: Extract<Msg, { target: 'offscreen' }>): Promise<unknown> {
  switch (msg.type) {
    case 'OFF_ACQUIRE':
      await acquire(msg.streamId);
      return { ok: true };
    case 'OFF_RELEASE':
      if (!recorder) releaseCapture();
      return { ok: true };
    case 'OFF_START':
      if (!stream) throw new Error('캡처 스트림이 없습니다. 다시 시도해 주세요.');
      if (recorder) throw new Error('이미 녹화 중입니다.');
      recorder = new Recorder(msg.recordingId, msg.rect, msg.options, msg.meta, msg.settings, msg.keys);
      try {
        await recorder.start();
      } catch (e) {
        recorder.abort();
        recorder = null;
        throw e;
      }
      return { ok: true };
    case 'OFF_CONTROL':
      if (!recorder) return { ok: false, error: '녹화 중이 아닙니다.' };
      if (msg.action === 'pause') recorder.pause();
      else if (msg.action === 'resume') recorder.resume();
      else void recorder.stop();
      return { ok: true };
    case 'CROP_UPDATE':
      recorder?.updateCrop(msg.rect);
      return { ok: true };
  }
}

/** 탭 스트림을 미리 열어 둔다. 캡처 중에는 탭 소리가 꺼지므로 바로 스피커로 다시 내보낸다. */
function mb(n: number): string {
  return `${(n / 1048576).toFixed(0)}MB`;
}

function log(line: string): void {
  console.log('[Clipnote offscreen]', line);
  broadcast({ target: 'broadcast', type: 'LOG', line: `[녹화] ${line}` });
}

async function acquire(streamId: string): Promise<void> {
  releaseCapture();
  const constraint = (maxFrameRate?: number): ChromeTabMediaConstraints => ({
    mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, ...(maxFrameRate && { maxWidth: 3840, maxHeight: 2160, maxFrameRate }) },
  });
  stream = await navigator.mediaDevices.getUserMedia({
    audio: constraint(),
    video: constraint(30),
  } as unknown as MediaStreamConstraints);
  audioCtx = new AudioContext();
  // 자동 재생 정책 때문에 멈춘 상태로 만들어질 수 있다. 멈춰 있으면 탭 소리도 안 들리고 받아쓰기도 안 된다.
  if (audioCtx.state !== 'running') await audioCtx.resume().catch(() => {});
  log(`오디오: ${stream.getAudioTracks().length ? '탭 소리 있음' : '탭 소리 트랙 없음'}, 처리 상태 ${audioCtx.state}`);
  tabSource = audioCtx.createMediaStreamSource(stream);
  tabSource.connect(audioCtx.destination);
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    if (recorder) {
      broadcast({ target: 'broadcast', type: 'SESSION_ERROR', code: 'CAPTURE_ENDED', message: '탭 캡처가 끊겨 지금까지 녹화한 부분을 저장합니다.' });
      void recorder.stop();
    }
  });
}

function releaseCapture(): void {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  tabSource = null;
  void audioCtx?.close().catch(() => {});
  audioCtx = null;
}

/** 녹화 영역 가장자리를 이만큼(CSS px) 안쪽으로 잘라 테두리나 주변이 섞이지 않게 한다 */
const CROP_INSET_CSS = 2;

function pickMime(withAudio: boolean): string {
  const candidates = withAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
}

class Recorder {
  private canvas!: OffscreenCanvas;
  private ctx2d!: OffscreenCanvasRenderingContext2D;
  private generator?: MediaStreamTrackGenerator<VideoFrame>;
  private pipeAbort = new AbortController();
  private mr!: MediaRecorder;
  private writer?: FileSystemWritableFileStream;
  private writeChain: Promise<void> = Promise.resolve();
  private bytes = 0;

  private startedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  private paused = false;
  private stopping: Promise<void> | null = null;
  private tick: ReturnType<typeof setInterval> | undefined;
  private framesSeen = 0;

  private analyser: AnalyserNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private chunker: Chunker | null = null;
  private queue: SttQueue | null = null;
  private sttLabel = '없음';
  private provider: { dispose?: () => void; maxChunkSec?: number } | null = null;
  private warnings: string[] = [];

  constructor(
    private readonly id: string,
    private crop: CropRect,
    private readonly options: RecordOptions,
    private readonly meta: { title: string; url: string },
    private readonly settings: Settings,
    private readonly keys: ApiKeys,
  ) {}

  /** 시작 도중 실패했을 때 열어 둔 것들을 닫는다 */
  abort(): void {
    clearInterval(this.tick);
    this.pipeAbort.abort();
    try {
      this.generator?.stop();
    } catch {
      /* 없음 */
    }
    this.worklet?.disconnect();
    void this.writer?.close().catch(() => {});
  }

  updateCrop(rect: CropRect): void {
    if (this.crop.visible && !rect.visible) {
      broadcast({ target: 'broadcast', type: 'WARN', code: 'OFFSCREEN_RECT', message: '녹화 영역이 화면 밖에 있습니다. 마지막 화면을 유지합니다.' });
    }
    this.crop = rect;
  }

  private elapsedMs(): number {
    if (!this.startedAt) return 0;
    const now = this.paused ? this.pausedAt : performance.now();
    return Math.max(0, now - this.startedAt - this.pausedTotal);
  }

  async start(): Promise<void> {
    const step = (t: string) => log(t);
    step('녹화 시작: 영상 트랙 확인');
    const s = stream!;
    const track = s.getVideoTracks()[0];
    if (!track) throw new Error('탭 영상 트랙이 없습니다.');
    const ts = track.getSettings();
    const px = toFrameRect(this.crop, ts.width ?? 1920, ts.height ?? 1080, CROP_INSET_CSS);
    if (!px) throw new Error('선택한 영역이 너무 작습니다.');
    const out = outputSize(px, this.settings.video.maxHeight);
    step(`캡처 ${ts.width}×${ts.height} → 영역 ${px.width}×${px.height} → 출력 ${out.width}×${out.height}`);
    if (typeof MediaStreamTrackProcessor === 'undefined' || typeof MediaStreamTrackGenerator === 'undefined') {
      throw new Error('이 크롬 버전은 영상 잘라내기 기능(MediaStreamTrackProcessor)을 지원하지 않습니다.');
    }

    // 1) 영상 잘라내기: 프레임이 들어올 때마다 고정 크기 캔버스에 선택 영역만 그린다.
    //    offscreen 문서에서는 requestAnimationFrame이 돌지 않으므로 프레임 스트림을 따라 처리한다.
    this.canvas = new OffscreenCanvas(out.width, out.height);
    this.ctx2d = this.canvas.getContext('2d', { alpha: false })!;
    this.ctx2d.fillStyle = '#000';
    this.ctx2d.fillRect(0, 0, out.width, out.height);
    const processor = new MediaStreamTrackProcessor<VideoFrame>({ track });
    this.generator = new MediaStreamTrackGenerator<VideoFrame>({ kind: 'video' });
    processor.readable
      .pipeThrough(new TransformStream<VideoFrame, VideoFrame>({ transform: (f, c) => this.onFrame(f, c) }))
      .pipeTo(this.generator.writable, { signal: this.pipeAbort.signal })
      .catch(() => {});

    // 2) 녹화
    const tracks: MediaStreamTrack[] = [this.generator];
    if (this.options.tabAudio) tracks.push(...s.getAudioTracks());
    this.mr = new MediaRecorder(new MediaStream(tracks), {
      mimeType: pickMime(this.options.tabAudio),
      videoBitsPerSecond: this.settings.video.bitsPerSecond,
    });
    step(`인코더: ${this.mr.mimeType || '기본'}`);
    this.writer = await openVideoWriter(this.id);
    step('저장 파일 열기 완료 (OPFS)');
    this.mr.ondataavailable = (e) => {
      if (!e.data.size) return;
      this.bytes += e.data.size;
      this.writeChain = this.writeChain.then(() => this.writer?.write(e.data));
    };

    // 3) 받아쓰기
    if (this.options.tabAudio) await this.setupStt(this.keys);
    else this.warn('탭 오디오를 끄고 녹화해 받아쓰기를 하지 않습니다.');

    const rec: Recording = {
      id: this.id,
      title: this.meta.title,
      sourceUrl: this.meta.url,
      createdAt: Date.now(),
      durationMs: 0,
      width: out.width,
      height: out.height,
      sizeBytes: 0,
      status: 'recording',
      sttEngine: this.sttLabel,
      language: this.options.language,
      warnings: [],
    };
    await db.recordings.put(rec);

    this.mr.start(1000);
    step(`녹화 중 · 받아쓰기: ${this.sttLabel}`);
    this.startedAt = performance.now();
    this.tick = setInterval(() => this.sendTick(), 500);
  }

  private async setupStt(keys: ApiKeys): Promise<void> {
    try {
      let lastLogged = -1;
      const provider = createStt(this.settings, keys, {
        onProgress: (percent, loaded, total) => {
          broadcast({ target: 'broadcast', type: 'MODEL_PROGRESS', percent, label: `음성 인식 모델 내려받는 중 (${mb(loaded)} / ${mb(total)})`, done: false });
          if (percent >= lastLogged + 25 || percent === 100) {
            lastLogged = percent;
            log(`모델 내려받기 ${percent}% (${mb(loaded)} / ${mb(total)})`);
          }
        },
        onStatus: (m) => log(m),
      });
      this.provider = provider;
      this.sttLabel = provider.label;
      if (provider.prepare) {
        const t0 = performance.now();
        provider
          .prepare()
          .then((dev) => {
            const sec = ((performance.now() - t0) / 1000).toFixed(1);
            log(`음성 인식 모델 준비 완료 (${dev === 'webgpu' ? '그래픽카드' : 'CPU'}, ${sec}초)`);
            broadcast({ target: 'broadcast', type: 'MODEL_PROGRESS', percent: 100, label: `음성 인식 준비 완료 (${dev === 'webgpu' ? '그래픽카드' : 'CPU'})`, done: true });
          })
          .catch((e: Error) => {
            this.warn(e.message);
            broadcast({ target: 'broadcast', type: 'WARN', code: 'STT_FAILED', message: e.message });
          });
      }
      this.queue = new SttQueue(
        provider,
        this.options.language,
        (segs) => {
          log(`받아쓰기 ${segs.length}문장 도착`);
          void db.segments.bulkAdd(segs.map((x) => ({ ...x, recordingId: this.id })));
          broadcast({ target: 'broadcast', type: 'STT_SEGMENT', recordingId: this.id, segments: segs });
        },
        (err) => {
          this.warn(`일부 구간을 받아 적지 못했습니다: ${err.message}`);
          broadcast({ target: 'broadcast', type: 'WARN', code: 'STT_FAILED', message: err.message });
        },
      );
    } catch (e) {
      if (!(e instanceof SttUnavailableError)) throw e;
      log(`받아쓰기 꺼짐: ${e.message}`);
      this.warn(e.message);
      broadcast({ target: 'broadcast', type: 'WARN', code: 'NO_STT_KEY', message: e.message });
    }

    const ctx = audioCtx!;
    if (!workletLoaded) {
      await ctx.audioWorklet.addModule(chrome.runtime.getURL('/pcm-worklet.js'));
      workletLoaded = true;
    }
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    tabSource!.connect(this.analyser);
    if (!this.queue) return;
    const maxSec = this.provider?.maxChunkSec ?? 35;
    this.chunker = new Chunker((c) => {
      const sec = (c.samples.length / c.sampleRate).toFixed(1);
      log(`받아쓰기 구간 보냄: ${Math.round(c.startMs / 1000)}초부터 ${sec}초 분량`);
      this.queue?.push(c);
    }, { maxSec, minSec: Math.max(10, maxSec - 10) });
    this.worklet = new AudioWorkletNode(ctx, 'pcm-downsampler');
    const mute = ctx.createGain();
    mute.gain.value = 0;
    tabSource!.connect(this.worklet);
    this.worklet.connect(mute).connect(ctx.destination);
    this.worklet.port.onmessage = (e: MessageEvent<Float32Array>) => {
      if (!this.paused && !this.stopping) this.chunker?.push(e.data);
    };
  }

  private onFrame(frame: VideoFrame, ctl: TransformStreamDefaultController<VideoFrame>): void {
    try {
      const vr = frame.visibleRect;
      const fw = vr?.width ?? frame.displayWidth;
      const fh = vr?.height ?? frame.displayHeight;
      const px = this.crop.visible ? toFrameRect(this.crop, fw, fh, CROP_INSET_CSS) : null;
      if (px) {
        // 비율을 유지해 맞추고 남는 곳은 검게 (녹화 중 요소 크기가 바뀌는 경우)
        const W = this.canvas.width;
        const H = this.canvas.height;
        const scale = Math.min(W / px.width, H / px.height);
        const dw = px.width * scale;
        const dh = px.height * scale;
        if (dw < W - 1 || dh < H - 1) this.ctx2d.fillRect(0, 0, W, H);
        this.ctx2d.drawImage(frame, (vr?.x ?? 0) + px.x, (vr?.y ?? 0) + px.y, px.width, px.height, (W - dw) / 2, (H - dh) / 2, dw, dh);
      }
      // 영역이 화면 밖이면 캔버스의 마지막 화면을 그대로 내보낸다
      ctl.enqueue(new VideoFrame(this.canvas, { timestamp: frame.timestamp }));
      this.framesSeen++;
      if (this.framesSeen === 30) void this.saveThumb();
      if (this.framesSeen === 60) this.checkBlack();
    } finally {
      frame.close();
    }
  }

  private async saveThumb(): Promise<void> {
    const w = 320;
    const h = Math.max(2, Math.round((this.canvas.height / this.canvas.width) * w));
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.drawImage(this.canvas, 0, 0, w, h);
    const thumb = await c.convertToBlob({ type: 'image/jpeg', quality: 0.75 });
    await db.recordings.update(this.id, { thumb });
  }

  /** 첫 2초 화면이 거의 검으면 DRM으로 막힌 영상일 가능성이 높다 */
  private checkBlack(): void {
    const c = new OffscreenCanvas(32, 18);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(this.canvas, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += (d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0);
    if (sum / (d.length / 4) / 3 < 4) {
      const m = '화면이 검게 녹화되고 있습니다. 저작권 보호(DRM)가 걸린 영상은 녹화할 수 없습니다.';
      this.warn(m);
      broadcast({ target: 'broadcast', type: 'WARN', code: 'BLACK_FRAME', message: m });
    }
  }

  private audioLevel(): number {
    if (!this.analyser) return 0;
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let s = 0;
    for (const v of buf) s += v * v;
    return Math.min(1, Math.sqrt(s / buf.length) * 4);
  }

  private sendTick(): void {
    broadcast({
      target: 'broadcast',
      type: 'REC_TICK',
      elapsedMs: this.elapsedMs(),
      sizeBytes: this.bytes,
      audioLevel: this.paused ? 0 : this.audioLevel(),
      paused: this.paused,
    });
  }

  private warn(m: string): void {
    if (!this.warnings.includes(m)) this.warnings.push(m);
  }

  pause(): void {
    if (this.paused || this.stopping) return;
    this.mr.pause();
    this.paused = true;
    this.pausedAt = performance.now();
    this.sendTick();
  }

  resume(): void {
    if (!this.paused || this.stopping) return;
    this.mr.resume();
    this.pausedTotal += performance.now() - this.pausedAt;
    this.paused = false;
    this.sendTick();
  }

  stop(): Promise<void> {
    this.stopping ??= this.finalize();
    return this.stopping;
  }

  private progress(step: 'video' | 'stt' | 'summary', done: boolean, detail?: string): void {
    broadcast({ target: 'broadcast', type: 'FINALIZE_PROGRESS', recordingId: this.id, step, done, detail });
  }

  private async finalize(): Promise<void> {
    const durationMs = this.elapsedMs();
    clearInterval(this.tick);
    try {
      // 1) 영상 마무리
      this.progress('video', false);
      if (this.mr.state !== 'inactive') {
        const stopped = new Promise((r) => this.mr.addEventListener('stop', r, { once: true }));
        this.mr.stop();
        await stopped;
      }
      await this.writeChain;
      await this.writer?.close();
      this.pipeAbort.abort();
      this.generator?.stop();
      this.worklet?.disconnect();
      this.chunker?.flush();
      releaseCapture(); // 탭 소리를 원래대로 돌려준다

      await db.recordings.update(this.id, { status: 'processing', durationMs });
      const raw = await readVideo(this.id);
      const fixed = await fixWebmDuration(raw, durationMs, { logger: false });
      await replaceVideo(this.id, fixed);
      await db.recordings.update(this.id, { sizeBytes: fixed.size });
      this.progress('video', true, `${(fixed.size / 1048576).toFixed(1)} MB`);

      // 2) 남은 받아쓰기
      if (this.queue) {
        const q = this.queue;
        const report = () => this.progress('stt', false, `남은 구간 ${q.pending}개`);
        report();
        const timer = setInterval(report, 2000);
        try {
          await q.drain();
        } finally {
          clearInterval(timer);
        }
      }
      this.progress('stt', true);
      this.provider?.dispose?.();

      // 3) 요약
      await this.summarize();

      await db.recordings.update(this.id, { status: 'done', warnings: this.warnings });
    } catch (e) {
      const message = (e as Error).message;
      await db.recordings.update(this.id, { status: 'error', error: message, warnings: this.warnings }).catch(() => {});
      broadcast({ target: 'broadcast', type: 'SESSION_ERROR', code: 'FINALIZE_FAILED', message, recordingId: this.id });
    } finally {
      releaseCapture();
      recorder = null;
      broadcast({ target: 'broadcast', type: 'SESSION_DONE', recordingId: this.id });
    }
  }

  private async summarize(): Promise<void> {
    const segments = await getSegments(this.id);
    if (!segments.length) {
      this.progress('summary', true, '받아 적은 내용이 없어 건너뜀');
      return;
    }
    let provider;
    try {
      provider = createSummary(this.settings, this.keys);
    } catch (e) {
      if (!(e instanceof SummaryUnavailableError)) throw e;
      this.warn(e.message);
      broadcast({ target: 'broadcast', type: 'WARN', code: 'NO_SUMMARY_KEY', message: e.message });
      this.progress('summary', true, '건너뜀');
      return;
    }
    this.progress('summary', false, provider.label);
    try {
      const note = await provider.summarize({ segments, title: this.meta.title, url: this.meta.url });
      await db.notes.put({ recordingId: this.id, note, model: provider.model, template: this.settings.summary.template, createdAt: Date.now() });
      this.progress('summary', true, provider.label);
    } catch (e) {
      // 요약이 실패해도 영상과 받아쓰기는 남긴다. 사이드 패널에서 다시 만들 수 있다.
      this.warn(`요약을 만들지 못했습니다: ${(e as Error).message}`);
      this.progress('summary', true, '실패');
    }
  }
}
