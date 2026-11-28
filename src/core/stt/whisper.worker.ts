import ortMjs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { env, pipeline, type AutomaticSpeechRecognitionPipeline, type ProgressInfo } from '@huggingface/transformers';
import type { WorkerIn, WorkerOut } from './whisper-protocol';

// 모델 파일은 Hugging Face에서 받아 브라우저 캐시에 둔다.
// 실행 엔진(ORT)은 라이브러리 기본값(외부 CDN) 대신 확장 안에 같이 빌드한 파일을 쓴다. 크롬 확장은 외부 코드를 못 불러온다.
env.allowLocalModels = false;
env.useBrowserCache = true;
// 라이브러리는 실행 파일(.mjs)을 blob: 주소로 바꿔 불러오는데, 확장 보안 정책(CSP)이 blob: 스크립트를 막는다
env.useWasmCache = false;
const wasm = env.backends.onnx.wasm;
if (wasm) {
  wasm.wasmPaths = {
    mjs: new URL(ortMjs, self.location.href).href,
    wasm: new URL(ortWasm, self.location.href).href,
  };
  wasm.numThreads = 1; // 확장 페이지는 cross-origin isolated가 아니라 멀티스레드를 못 쓴다
}

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

let asr: AutomaticSpeechRecognitionPipeline | null = null;
let loading: Promise<void> | null = null;
let device: 'webgpu' | 'wasm' = 'wasm';

interface GpuAdapter {
  features: Set<string>;
}

async function detectGpu(): Promise<{ ok: boolean; f16: boolean }> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<GpuAdapter | null> } }).gpu;
  if (!gpu) return { ok: false, f16: false };
  try {
    const a = await gpu.requestAdapter();
    return a ? { ok: true, f16: a.features.has('shader-f16') } : { ok: false, f16: false };
  } catch {
    return { ok: false, f16: false };
  }
}

function progressHandler(): (p: ProgressInfo) => void {
  const files = new Map<string, { loaded: number; total: number }>();
  let last = -1;
  return (p) => {
    let loaded = 0;
    let total = 0;
    if (p.status === 'progress_total') {
      loaded = p.loaded;
      total = p.total;
    } else if (p.status === 'progress') {
      files.set(p.file, { loaded: p.loaded, total: p.total });
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
    } else return;
    const pct = total ? Math.floor((loaded / total) * 100) : 0;
    if (pct !== last) {
      last = pct;
      post({ type: 'progress', loaded, total, percent: pct });
    }
  };
}

async function load(model: string): Promise<void> {
  const repo = `onnx-community/whisper-${model}`;
  const gpu = await detectGpu();
  const attempts: { device: 'webgpu' | 'wasm'; dtype: Record<string, string> }[] = [];
  if (gpu.ok) attempts.push({ device: 'webgpu', dtype: { encoder_model: gpu.f16 ? 'fp16' : 'fp32', decoder_model_merged: 'q4' } });
  attempts.push({ device: 'wasm', dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' } });

  let lastErr: unknown;
  for (const a of attempts) {
    try {
      post({ type: 'status', message: `${a.device === 'webgpu' ? '그래픽카드(WebGPU)' : 'CPU(WASM)'}로 ${repo} 불러오는 중` });
      asr = (await pipeline('automatic-speech-recognition', repo, {
        device: a.device,
        dtype: a.dtype as never,
        progress_callback: progressHandler(),
      })) as AutomaticSpeechRecognitionPipeline;
      device = a.device;
      return;
    } catch (e) {
      lastErr = e;
      post({ type: 'status', message: `${a.device} 실패: ${(e as Error).message}` });
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

const LANG: Record<string, string> = { ko: 'korean', en: 'english', ja: 'japanese' };

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const m = ev.data;
  if (m.type === 'load') {
    try {
      loading ??= load(m.model);
      await loading;
      post({ type: 'ready', device });
    } catch (e) {
      loading = null;
      post({ type: 'error', message: `Whisper 모델을 불러오지 못했습니다: ${(e as Error).message}` });
    }
    return;
  }
  if (m.type === 'run') {
    try {
      if (!asr) throw new Error('모델이 아직 준비되지 않았습니다.');
      const out = await asr(m.samples, {
        language: m.language && LANG[m.language] ? LANG[m.language] : undefined,
        task: 'transcribe',
        return_timestamps: true,
      });
      const dur = m.samples.length / 16000;
      const chunks = (out.chunks ?? [{ timestamp: [0, dur] as [number, number], text: out.text }]).map((c) => ({
        start: c.timestamp[0] ?? 0,
        end: c.timestamp[1] ?? dur,
        text: c.text,
      }));
      post({ type: 'result', id: m.id, chunks });
    } catch (e) {
      post({ type: 'error', id: m.id, message: (e as Error).message });
    }
  }
};
