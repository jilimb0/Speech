import { ApiClient } from '@tgwrapper/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { sessions, transcribe, log, telegram, limits } = vi.hoisted(() => ({
  limits: [] as (number | undefined)[],
  sessions: {
    countTodaySessions: vi.fn(async () => 0),
    createSession: vi.fn(async () => ({ id: 's1' })),
    getUserByTelegramId: vi.fn(async () => ({ id: 'u1', plan: 'free' })),
    upsertUser: vi.fn(),
  },
  transcribe: vi.fn(),
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
  telegram: { client: undefined as unknown },
}));

vi.mock('@speech/sessions', () => sessions);
vi.mock('@speech/speech', () => ({
  FasterWhisperProvider: class {
    constructor(options?: { timeoutMs?: number }) {
      limits.push(options?.timeoutMs);
    }
  },
  ManagedWhisperProvider: class {},
  InMemoryTranscriptionCache: class {},
  SpeechService: class {
    transcribe = transcribe;
    constructor(_provider: unknown, options?: { timeoutMs?: number }) {
      limits.push(options?.timeoutMs);
    }
  },
  withTempAudioFile: (
    _kind: string,
    _audio: Buffer,
    _ext: string,
    use: (path: string) => unknown,
  ) => use('/tmp/voice.ogg'),
}));
vi.mock('../../config.js', () => ({
  config: {
    webAppUrl: 'https://app.example/',
    freeDailySessionLimit: 2,
    minAudioDurationSec: 5,
    maxAudioDurationSec: 90,
  },
}));
vi.mock('../../log.js', () => ({ log }));
vi.mock('../telegram-api.js', () => ({
  getApiClient: () => telegram.client,
  TELEGRAM_FILE_BASE: 'https://files.example',
}));

import { handleVoiceMessage } from './voice.js';

/** What Telegram itself sends; the real ApiClient unwraps `result`. */
const TELEGRAM_RESULTS: Record<string, unknown> = {
  getFile: { file_id: 'f', file_path: 'voice/file_1.oga' },
  sendMessage: { message_id: 77 },
  deleteMessage: true,
};

const oggFile = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(20)]);

describe('voice message processing', () => {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const downloadFile = vi.fn(async (_url: string) => new Response(oggFile));

  beforeEach(() => {
    vi.clearAllMocks();
    calls.length = 0;
    vi.stubGlobal('fetch', downloadFile);
    telegram.client = new ApiClient({
      token: '1:test',
      fetchImpl: async (input, init) => {
        const method = String(input).split('/').at(-1) ?? '';
        calls.push({ method, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return Response.json({ ok: true, result: TELEGRAM_RESULTS[method] });
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('gives the Raspberry Pi enough time for a 90 s recording, within the 300 s of the bridge', () => {
    expect(limits).toHaveLength(2);
    for (const limit of limits) {
      expect(limit).toBeGreaterThan(90_000 * 1.8);
      expect(limit).toBeLessThan(300_000);
    }
  });

  it('downloads the file, saves the analysis and replaces the status message with the report', async () => {
    const text = 'ну вот как бы это проверка записи';
    transcribe.mockResolvedValue({ rawTranscript: text, normalizedTranscript: text, status: 'ok' });
    const sendMessage = vi.fn(async (_chatId: number, _text: string, _extra?: unknown) => {});

    await handleVoiceMessage(
      { sendMessage } as never,
      { chat: { id: 5 }, from: { id: 42 } } as never,
      { file_id: 'f', duration: 17, mime_type: 'audio/ogg' },
    );

    expect(log.error).not.toHaveBeenCalled();
    expect(downloadFile.mock.calls[0]?.[0]).toBe('https://files.example/voice/file_1.oga');
    expect(sessions.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', rawTranscript: text }),
    );
    expect(calls.find(({ method }) => method === 'deleteMessage')?.body).toEqual({
      chat_id: 5,
      message_id: 77,
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[1]).toContain('Результат анализа');
  });

  it('includes masked Clean Speech summary in Telegram report when profanity is detected', async () => {
    const text = 'ну это блядь проверка чистой речи';
    transcribe.mockResolvedValue({ rawTranscript: text, normalizedTranscript: text, status: 'ok' });
    const sendMessage = vi.fn(async (_chatId: number, _text: string, _extra?: unknown) => {});

    await handleVoiceMessage(
      { sendMessage } as never,
      { chat: { id: 5 }, from: { id: 42 } } as never,
      { file_id: 'f', duration: 17, mime_type: 'audio/ogg' },
    );

    const reportText = String(sendMessage.mock.calls.at(-1)?.[1] ?? '');
    expect(reportText).toMatch(/Clean Speech: 1/);
    expect(reportText).toMatch(/«б\*\*\*\*»/);
  });
});
