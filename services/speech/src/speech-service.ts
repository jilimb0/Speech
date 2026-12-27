import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AudioSegment, TranscriptionStatus } from '@speech/shared';
import { withTempAudioFile } from './temp-audio.js';

export interface TranscriptionResult {
  rawTranscript: string;
  normalizedTranscript: string;
  status: TranscriptionStatus;
  processingTimeMs: number;
  segments?: AudioSegment[];
  cached?: boolean;
}

export const DEFAULT_LANGUAGE = 'ru';

export interface SpeechRecognitionProvider {
  /** `language` is an ISO 639-1 code. */
  transcribe(audioFilePath: string, language: string): Promise<TranscriptionResult>;
}

export interface TranscriptionCache {
  get(hash: string): Promise<TranscriptionResult | null>;
  set(hash: string, result: TranscriptionResult): Promise<void>;
  has(hash: string): Promise<boolean>;
  clear?(): Promise<void>;
}

/** Recognised text can be private, so it stays only for quick repeats (ADR-0001). */
export const TRANSCRIPT_TTL_MS = 24 * 60 * 60 * 1000;

export interface SpeechServiceOptions {
  cache?: TranscriptionCache;
  timeoutMs?: number;
}

/**
 * Встроенный быстрый кэш транскрипций в памяти (с TTL и LRU-вытеснением).
 * Защищает от повторных затрат на Whisper API при повторной обработке аудио.
 */
export class InMemoryTranscriptionCache implements TranscriptionCache {
  private readonly store = new Map<
    string,
    { result: TranscriptionResult; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(
    private readonly ttlMs: number = TRANSCRIPT_TTL_MS,
    private readonly maxSize: number = 1000,
  ) {}

  async get(hash: string): Promise<TranscriptionResult | null> {
    return this.store.get(hash)?.result ?? null;
  }

  private erase(hash: string): void {
    clearTimeout(this.store.get(hash)?.timer);
    this.store.delete(hash);
  }

  async set(hash: string, result: TranscriptionResult): Promise<void> {
    this.erase(hash);
    if (this.store.size >= this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.erase(oldestKey);
    }
    /* A timer, because a check on reading would keep text that nobody asks for again */
    const timer = setTimeout(() => this.erase(hash), this.ttlMs);
    timer.unref();
    this.store.set(hash, { result, timer });
  }

  async has(hash: string): Promise<boolean> {
    return (await this.get(hash)) !== null;
  }

  async clear(): Promise<void> {
    for (const hash of [...this.store.keys()]) this.erase(hash);
  }
}

export class SpeechService {
  private readonly cache: TranscriptionCache | undefined;
  private readonly timeoutMs: number;

  constructor(
    private readonly provider: SpeechRecognitionProvider,
    cacheOrOptions?: TranscriptionCache | SpeechServiceOptions,
  ) {
    if (cacheOrOptions && 'get' in cacheOrOptions) {
      this.cache = cacheOrOptions;
      this.timeoutMs = 30_000;
    } else {
      this.cache = cacheOrOptions?.cache;
      this.timeoutMs = cacheOrOptions?.timeoutMs ?? 30_000;
    }
  }

  computeAudioHashFromBuffer(buffer: Buffer): string {
    return createHash('sha256').update(buffer).digest('hex');
  }

  async computeAudioHash(audioFilePath: string): Promise<string> {
    const buffer = await readFile(audioFilePath);
    return this.computeAudioHashFromBuffer(buffer);
  }

  private withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Transcription timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      promise
        .then((res) => {
          clearTimeout(timer);
          resolve(res);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  /** One recording gives different text in different languages, so the key names both (ADR-0001). */
  private buildCacheKey(audioHash: string, language: string): string {
    return `${audioHash}:${language}`;
  }

  async transcribe(
    audioFilePath: string,
    language = DEFAULT_LANGUAGE,
  ): Promise<TranscriptionResult> {
    let cacheKey: string | null = null;

    if (this.cache) {
      try {
        cacheKey = this.buildCacheKey(await this.computeAudioHash(audioFilePath), language);
        const cached = await this.cache.get(cacheKey);
        if (cached) {
          return {
            ...cached,
            cached: true,
            processingTimeMs: 0,
          };
        }
      } catch (err) {
        console.error('[UDPA-Handled]', err);
        // Если чтение или хэш не удались, продолжаем прямой вызов провайдера
      }
    }

    const result = await this.withTimeout(
      this.provider.transcribe(audioFilePath, language),
      this.timeoutMs,
    );

    if (this.cache && cacheKey && result.status !== 'failed') {
      await this.cache.set(cacheKey, result);
    }

    return result;
  }

  async transcribeBuffer(
    buffer: Buffer,
    fileExt = 'ogg',
    language = DEFAULT_LANGUAGE,
  ): Promise<TranscriptionResult> {
    const cacheKey = this.buildCacheKey(this.computeAudioHashFromBuffer(buffer), language);

    if (this.cache) {
      const cached = await this.cache.get(cacheKey);
      if (cached) {
        return {
          ...cached,
          cached: true,
          processingTimeMs: 0,
        };
      }
    }

    const result = await withTempAudioFile('buffer', buffer, fileExt, (path) =>
      this.withTimeout(this.provider.transcribe(path, language), this.timeoutMs),
    );
    if (this.cache && result.status !== 'failed') {
      await this.cache.set(cacheKey, result);
    }
    return result;
  }
}
