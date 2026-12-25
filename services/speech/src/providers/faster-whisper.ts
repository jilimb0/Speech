import { createReadStream } from 'node:fs';
import { requireEnv } from '@speech/shared';
import type { SpeechRecognitionProvider, TranscriptionResult } from '../speech-service.js';

export class FasterWhisperProvider implements SpeechRecognitionProvider {
  private readonly serviceUrl: string;
  private readonly timeoutMs: number;

  constructor(options?: { timeoutMs?: number }) {
    this.serviceUrl = requireEnv('FASTER_WHISPER_URL');
    this.timeoutMs = options?.timeoutMs ?? 30_000;
  }

  async transcribe(audioFilePath: string, language: string): Promise<TranscriptionResult> {
    const startTime = Date.now();

    const chunks: Buffer[] = [];
    for await (const chunk of createReadStream(audioFilePath)) {
      chunks.push(chunk as Buffer);
    }
    const buffer = Buffer.concat(chunks);
    const blob = new Blob([buffer], { type: 'audio/ogg' });

    const formData = new FormData();
    formData.append('file', blob, 'audio.ogg');
    formData.append('language', language);

    const response = await fetch(`${this.serviceUrl}/transcribe`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`FasterWhisper service error ${response.status}: ${errorText}`);
    }

    const data = (await response.json()) as {
      text: string;
      confidence?: number;
    };

    const rawTranscript = data.text.trim();
    const normalizedTranscript = normalizeTranscript(rawTranscript);
    const processingTimeMs = Date.now() - startTime;

    const status =
      rawTranscript.length < 10 || (data.confidence !== undefined && data.confidence < 0.5)
        ? 'uncertain'
        : 'ok';

    return {
      rawTranscript,
      normalizedTranscript,
      status,
      processingTimeMs,
    };
  }
}

function normalizeTranscript(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:«»"'()\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
