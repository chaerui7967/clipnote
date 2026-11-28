export type WorkerIn =
  | { type: 'load'; model: string }
  | { type: 'run'; id: number; samples: Float32Array; language?: string };

export type WorkerOut =
  | { type: 'progress'; loaded: number; total: number; percent: number }
  | { type: 'status'; message: string }
  | { type: 'ready'; device: 'webgpu' | 'wasm' }
  | { type: 'result'; id: number; chunks: { start: number; end: number; text: string }[] }
  | { type: 'error'; id?: number; message: string };
