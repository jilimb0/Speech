import { describe, expect, it, vi } from 'vitest';
import {
  createWebGpuWhisperTranscriber,
  isWebGpuAvailable,
  selectWhisperBackend,
} from './webgpuWhisper';

describe('webgpuWhisper adapter', () => {
  it('detects WebGPU safely in SSR and selects backend', () => {
    expect(isWebGpuAvailable(undefined)).toBe(false);
    expect(isWebGpuAvailable({ gpu: {} })).toBe(true);
    expect(selectWhisperBackend({ preferLocal: true, webGpuAvailable: true })).toBe(
      'webgpu-whisper',
    );
    expect(selectWhisperBackend({ preferLocal: true, webGpuAvailable: false })).toBe(
      'server-fallback',
    );
  });

  it('uses local WebGPU Whisper when available and falls back on error', async () => {
    const loadPipeline = vi.fn(async () => async () => ({ text: 'local transcript' }));
    const fallbackTranscribe = vi.fn(async () => ({ text: 'server transcript' }));

    const transcriber = createWebGpuWhisperTranscriber({
      navigatorObj: { gpu: {} },
      loadPipeline,
      fallbackTranscribe,
    });

    const audio = new Float32Array([0.1, 0.2]);
    const localRes = await transcriber.transcribe(audio);
    expect(localRes).toEqual({ text: 'local transcript', backend: 'webgpu-whisper' });
    expect(fallbackTranscribe).not.toHaveBeenCalled();

    const failing = createWebGpuWhisperTranscriber({
      navigatorObj: { gpu: {} },
      loadPipeline: async () => {
        throw new Error('WebGPU OOM');
      },
      fallbackTranscribe,
    });
    const fbRes = await failing.transcribe(audio);
    expect(fbRes).toEqual({ text: 'server transcript', backend: 'server-fallback' });
  });
});
