import crypto from 'node:crypto';
import {
  DEFAULT_LANGUAGE,
  FasterWhisperProvider,
  InMemoryTranscriptionCache,
  SpeechService,
  type TranscriptionResult,
  withTempAudioFile,
} from '@speech/speech';
import type { FastifyInstance } from 'fastify';

export const MAX_AUDIO_FILE_SIZE = 20 * 1024 * 1024; // 20MB limit (ADR-0002)
const MAX_JSON_BODY_SIZE = 30 * 1024 * 1024; // Accommodates 20MB base64-encoded JSON payload
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days (ADR-0001)
const TRANSCRIBE_TIMEOUT_MS = 30_000; // 30s (ADR-0001)

type AudioFormat = 'ogg' | 'wav' | 'mp3' | 'm4a' | 'flac';

export interface B2bSpeechService {
  transcribe(audioFilePath: string, language: string): Promise<TranscriptionResult>;
}

export interface B2bTranscribeRouteOptions {
  speechService?: B2bSpeechService;
  internalServiceKey?: string;
  fetchImpl?: typeof fetch;
}

interface JsonTranscribeBody {
  audio?: unknown;
  audioBase64?: unknown;
  audioUrl?: unknown;
  language?: unknown;
}

interface TranscribeQuery {
  language?: string;
}

function detectAudioFormat(buf: Buffer): AudioFormat | null {
  if (buf.length < 12) return null;

  const head4 = buf.toString('ascii', 0, 4);
  if (head4 === 'OggS') return 'ogg';
  if (head4 === 'fLaC') return 'flac';
  if (head4 === 'RIFF') {
    return buf.toString('ascii', 8, 12) === 'WEBP' ? null : 'wav';
  }
  if (buf.toString('ascii', 4, 8) === 'ftyp') return 'm4a';

  const isMp3Id3 = buf.toString('ascii', 0, 3) === 'ID3';
  const isMp3Sync = buf[0] === 0xff && ((buf[1] ?? 0) & 0xe0) === 0xe0;
  return isMp3Id3 || isMp3Sync ? 'mp3' : null;
}

/**
 * Validates audio buffer headers against recognized container magic bytes
 * (OGG, WAV, MP3, MP4/M4A, FLAC) per ADR-0002.
 */
export function validateAudioMagicBytes(buf: Buffer): boolean {
  return detectAudioFormat(buf) !== null;
}

function verifyServiceKey(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function resolveLanguage(bodyLang: unknown, queryLang: string | undefined): string {
  const candidate = typeof bodyLang === 'string' ? bodyLang : queryLang;
  if (!candidate) return DEFAULT_LANGUAGE;
  const trimmed = candidate.trim();
  return /^[a-zA-Z]{2,5}(-[a-zA-Z]{2,4})?$/.test(trimmed) ? trimmed : DEFAULT_LANGUAGE;
}

/** Whisper knows two-letter codes only: `en-US` becomes `en`. */
function toWhisperLanguage(language: string): string {
  return (language.split('-')[0] ?? language).toLowerCase();
}

const HEADER_DELIMITER = Buffer.from('\r\n\r\n');
const CLOSING_DASHES = Buffer.from('--');

function parseMultipartPart(
  rawBody: Buffer,
  partStart: number,
  nextBoundary: number,
): { fileBuffer?: Buffer; language?: string } {
  const headerEnd = rawBody.indexOf(HEADER_DELIMITER, partStart);
  if (headerEnd === -1 || headerEnd >= nextBoundary) return {};

  const headersText = rawBody.subarray(partStart, headerEnd).toString('utf8');
  const contentStart = headerEnd + HEADER_DELIMITER.length;
  const hasCrlfSuffix = rawBody[nextBoundary - 2] === 0x0d && rawBody[nextBoundary - 1] === 0x0a;
  const contentEnd = hasCrlfSuffix ? nextBoundary - 2 : nextBoundary;
  const partContent = rawBody.subarray(contentStart, contentEnd);

  if (/name="file"|filename="/i.test(headersText)) {
    return { fileBuffer: Buffer.from(partContent) };
  }
  if (/name="language"/i.test(headersText)) {
    return { language: partContent.toString('utf8').trim() };
  }
  return {};
}

function extractMultipartAudio(
  rawBody: Buffer,
  contentType: string,
  queryLang: string | undefined,
): { buffer: Buffer; language: string } | { status: number; error: string } {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) {
    return { status: 400, error: 'Missing multipart boundary' };
  }

  const boundaryMarker = Buffer.from(`--${boundary}`);
  let fileBuffer: Buffer | null = null;
  let formLang: string | undefined;

  let cursor = rawBody.indexOf(boundaryMarker);
  while (cursor !== -1) {
    const partStart = cursor + boundaryMarker.length;
    if (rawBody.subarray(partStart, partStart + 2).equals(CLOSING_DASHES)) break;
    const nextBoundary = rawBody.indexOf(boundaryMarker, partStart);
    if (nextBoundary === -1) break;

    const parsedPart = parseMultipartPart(rawBody, partStart, nextBoundary);
    if (parsedPart.fileBuffer) fileBuffer = parsedPart.fileBuffer;
    if (parsedPart.language) formLang = parsedPart.language;
    cursor = nextBoundary;
  }

  if (!fileBuffer || fileBuffer.length === 0) {
    return { status: 400, error: 'Missing audio file part in multipart/form-data' };
  }

  return {
    buffer: fileBuffer,
    language: resolveLanguage(formLang, queryLang),
  };
}

const PRIVATE_IPV4_PREFIXES = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

export function validateSafeAudioUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) return null;
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return null;
  }
  if (PRIVATE_IPV4_PREFIXES.some((re) => re.test(hostname))) {
    return null;
  }
  if (
    hostname === '::1' ||
    hostname === '::' ||
    hostname.startsWith('fc') ||
    hostname.startsWith('fd') ||
    hostname.startsWith('fe80')
  ) {
    return null;
  }
  return parsed;
}

/** Returns null as soon as the body grows over the limit, without reading the rest. */
async function readWithinLimit(response: Response): Promise<Buffer | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_AUDIO_FILE_SIZE) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function toDownloadError(err: unknown): { status: number; error: string } {
  const message = err instanceof Error ? err.message : 'Failed to fetch audioUrl';
  const isTimeout = /timeout|aborted/i.test(message);
  return { status: isTimeout ? 504 : 502, error: `Failed to fetch audioUrl: ${message}` };
}

async function downloadAudioUrl(
  rawUrl: string,
  fetchImpl: typeof fetch,
): Promise<{ buffer: Buffer } | { status: number; error: string }> {
  const safeUrl = validateSafeAudioUrl(rawUrl);
  if (!safeUrl) {
    return { status: 400, error: 'Invalid or unsafe audioUrl: HTTPS public URL required' };
  }

  let response: Response;
  try {
    response = await fetchImpl(safeUrl.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    return toDownloadError(err);
  }

  if (!response.ok) {
    return { status: 502, error: `Upstream audioUrl returned HTTP ${response.status}` };
  }

  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_FILE_SIZE) {
      return { status: 413, error: 'Audio payload exceeds maximum permitted size of 20MB' };
    }
  }

  try {
    const buffer = await readWithinLimit(response);
    return buffer
      ? { buffer }
      : { status: 413, error: 'Audio payload exceeds maximum permitted size of 20MB' };
  } catch (err) {
    return toDownloadError(err);
  }
}

async function extractAudioBuffer(
  body: unknown,
  queryLang: string | undefined,
  contentType: string | undefined,
  fetchImpl: typeof fetch,
): Promise<{ buffer: Buffer; language: string } | { status: number; error: string }> {
  if (Buffer.isBuffer(body)) {
    if (contentType && /^multipart\/form-data/i.test(contentType)) {
      return extractMultipartAudio(body, contentType, queryLang);
    }
    return { buffer: body, language: resolveLanguage(undefined, queryLang) };
  }

  if (!body || typeof body !== 'object') {
    return {
      status: 400,
      error:
        'Unsupported request body: send binary audio, multipart/form-data, or JSON { audio | audioUrl }',
    };
  }

  const jsonBody = body as JsonTranscribeBody;
  if (typeof jsonBody.audioUrl === 'string' && jsonBody.audioUrl.trim().length > 0) {
    const downloaded = await downloadAudioUrl(jsonBody.audioUrl.trim(), fetchImpl);
    if ('error' in downloaded) {
      return downloaded;
    }
    return {
      buffer: downloaded.buffer,
      language: resolveLanguage(jsonBody.language, queryLang),
    };
  }

  const rawAudio = jsonBody.audio ?? jsonBody.audioBase64;
  if (typeof rawAudio !== 'string' || rawAudio.trim().length === 0) {
    return { status: 400, error: 'Missing base64 audio or audioUrl payload' };
  }

  const stripped = rawAudio.replace(/^data:[^;]+;base64,/, '').trim();
  return {
    buffer: Buffer.from(stripped, 'base64'),
    language: resolveLanguage(jsonBody.language, queryLang),
  };
}

function validateAudioBuffer(
  audioBuffer: Buffer,
): { format: AudioFormat } | { status: number; error: string } {
  if (audioBuffer.length > MAX_AUDIO_FILE_SIZE) {
    return {
      status: 413,
      error: 'Audio payload exceeds maximum permitted size of 20MB',
    };
  }
  const format = detectAudioFormat(audioBuffer);
  if (!format) {
    return {
      status: 400,
      error: 'Invalid audio format: unrecognized magic bytes',
    };
  }
  return { format };
}

function getErrorStatus(err: unknown): { status: number; message: string } {
  const message = err instanceof Error ? err.message : 'Transcription failed';
  const isTimeout = message.includes('timed out') || message.includes('Timeout');
  return { status: isTimeout ? 504 : 502, message };
}

export async function b2bTranscribeRoutes(
  app: FastifyInstance,
  options?: B2bTranscribeRouteOptions,
): Promise<void> {
  let defaultSpeechService: B2bSpeechService | undefined;

  function getSpeechService(): B2bSpeechService {
    if (options?.speechService) return options.speechService;
    if (!defaultSpeechService) {
      const provider = new FasterWhisperProvider({ timeoutMs: TRANSCRIBE_TIMEOUT_MS });
      const cache = new InMemoryTranscriptionCache(CACHE_TTL_MS);
      defaultSpeechService = new SpeechService(provider, {
        cache,
        timeoutMs: TRANSCRIBE_TIMEOUT_MS,
      });
    }
    return defaultSpeechService;
  }

  app.addContentTypeParser<Buffer>(
    /^audio\/.*/,
    { parseAs: 'buffer', bodyLimit: MAX_AUDIO_FILE_SIZE },
    (_request, payload, done) => done(null, payload),
  );

  app.addContentTypeParser<Buffer>(
    ['application/octet-stream', 'video/ogg', 'video/mp4'],
    { parseAs: 'buffer', bodyLimit: MAX_AUDIO_FILE_SIZE },
    (_request, payload, done) => done(null, payload),
  );

  app.addContentTypeParser<Buffer>(
    /^multipart\/form-data/i,
    { parseAs: 'buffer', bodyLimit: MAX_JSON_BODY_SIZE },
    (_request, payload, done) => done(null, payload),
  );

  app.addHook('onRequest', async (request, reply) => {
    const headerKey = request.headers['x-internal-service-key'];
    const authHeader = request.headers.authorization;
    const bearerKey =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
    const rawKey = typeof headerKey === 'string' && headerKey.length > 0 ? headerKey : bearerKey;
    if (typeof rawKey !== 'string' || rawKey.length === 0) {
      return reply.code(401).send({ ok: false, error: 'Missing x-internal-service-key header' });
    }

    const expectedKey = options?.internalServiceKey ?? process.env.INTERNAL_SERVICE_KEY;
    if (!expectedKey) {
      return reply
        .code(500)
        .send({ ok: false, error: 'Server misconfiguration: INTERNAL_SERVICE_KEY missing' });
    }

    if (!verifyServiceKey(rawKey, expectedKey)) {
      return reply.code(403).send({ ok: false, error: 'Invalid internal service key' });
    }
  });

  app.post<{ Querystring: TranscribeQuery }>(
    '/api/v1/b2b/transcribe',
    { bodyLimit: MAX_JSON_BODY_SIZE },
    async (request, reply) => {
      let audioBuffer: Buffer | null = null;

      try {
        const extracted = await extractAudioBuffer(
          request.body,
          request.query.language,
          request.headers['content-type'],
          options?.fetchImpl ?? fetch,
        );
        if ('error' in extracted) {
          return reply.code(extracted.status).send({ ok: false, error: extracted.error });
        }

        audioBuffer = extracted.buffer;
        const validation = validateAudioBuffer(audioBuffer);
        if ('error' in validation) {
          return reply.code(validation.status).send({ ok: false, error: validation.error });
        }

        const result = await withTempAudioFile('b2b', audioBuffer, validation.format, (path) =>
          getSpeechService().transcribe(path, toWhisperLanguage(extracted.language)),
        );
        const isCached = Boolean(result.cached);
        void reply.header('X-Cache-Hit', isCached ? 'true' : 'false');
        return {
          ok: true,
          text: result.rawTranscript,
          language: extracted.language,
          cached: isCached,
        };
      } catch (err) {
        request.log.error({ err }, 'B2B transcription failed');
        const { status, message } = getErrorStatus(err);
        return reply.code(status).send({ ok: false, error: message });
      } finally {
        audioBuffer?.fill(0);
      }
    },
  );
}
