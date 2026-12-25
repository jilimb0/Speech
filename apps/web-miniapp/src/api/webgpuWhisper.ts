export type WhisperBackend = 'webgpu-whisper' | 'server-fallback';

export interface WebGpuWhisperOptions {
  modelId?: string;
  navigatorObj?: { gpu?: unknown };
  loadPipeline?: (
    task: 'automatic-speech-recognition',
    modelId: string,
  ) => Promise<(audio: Float32Array | Blob) => Promise<{ text: string }>>;
  fallbackTranscribe: (audio: Float32Array | Blob) => Promise<{ text: string }>;
}

/**
 * SSR-safe check for browser WebGPU availability.
 */
export function isWebGpuAvailable(
  navigatorObj: { gpu?: unknown } | undefined = typeof navigator !== 'undefined'
    ? (navigator as { gpu?: unknown })
    : undefined,
): boolean {
  return Boolean(navigatorObj && 'gpu' in navigatorObj && navigatorObj.gpu);
}

export function selectWhisperBackend(params: {
  preferLocal?: boolean;
  webGpuAvailable?: boolean;
}): WhisperBackend {
  const preferLocal = params.preferLocal ?? true;
  const available = params.webGpuAvailable ?? isWebGpuAvailable();
  return preferLocal && available ? 'webgpu-whisper' : 'server-fallback';
}

/**
 * Creates a client-side WebGPU Whisper transcriber with automatic fallback to server ASR.
 *
 * NOT WIRED IN: nothing in the app calls this, and no ASR runtime is installed to supply
 * `loadPipeline`. All audio is transcribed on the server. The open task is in ROADMAP.md.
 */
export function createWebGpuWhisperTranscriber(options: WebGpuWhisperOptions) {
  const modelId = options.modelId ?? 'onnx-community/whisper-tiny';
  let cachedPipeline: ((audio: Float32Array | Blob) => Promise<{ text: string }>) | null = null;

  return {
    async transcribe(
      audio: Float32Array | Blob,
      preferLocal = true,
    ): Promise<{ text: string; backend: WhisperBackend }> {
      const backend = selectWhisperBackend({
        preferLocal,
        webGpuAvailable: isWebGpuAvailable(options.navigatorObj),
      });

      if (backend === 'webgpu-whisper' && options.loadPipeline) {
        try {
          if (!cachedPipeline) {
            cachedPipeline = await options.loadPipeline('automatic-speech-recognition', modelId);
          }
          const out = await cachedPipeline(audio);
          return { text: out.text, backend: 'webgpu-whisper' };
        } catch {
          const fallback = await options.fallbackTranscribe(audio);
          return { text: fallback.text, backend: 'server-fallback' };
        }
      }

      const fallback = await options.fallbackTranscribe(audio);
      return { text: fallback.text, backend: 'server-fallback' };
    },
  };
}
