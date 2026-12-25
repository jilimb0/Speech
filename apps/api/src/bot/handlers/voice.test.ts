import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sessions, callApi } = vi.hoisted(() => ({
  sessions: {
    countTodaySessions: vi.fn(async () => 0),
    createSession: vi.fn(),
    getUserByTelegramId: vi.fn(async () => ({ id: 'u1', plan: 'free' })),
    upsertUser: vi.fn(),
  },
  callApi: vi.fn(async (_method: string, _params: Record<string, unknown>) => ({ result: {} })),
}));

vi.mock('@speech/sessions', () => sessions);
vi.mock('@speech/speech', () => ({
  FasterWhisperProvider: class {},
  ManagedWhisperProvider: class {},
  InMemoryTranscriptionCache: class {},
  SpeechService: class {},
  withTempAudioFile: vi.fn(),
}));
vi.mock('../../config.js', () => ({
  config: {
    webAppUrl: 'https://app.example',
    premiumStarPrice: 60,
    freeDailySessionLimit: 2,
    minAudioDurationSec: 15,
    maxAudioDurationSec: 90,
  },
}));
vi.mock('../../log.js', () => ({ log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock('../telegram-api.js', () => ({
  getApiClient: () => ({ callApiUnsafe: callApi }),
  TELEGRAM_FILE_BASE: 'https://files.example',
}));

import { handleVoiceMessage, type VoiceMessage } from './voice.js';

const BUSY = 'ещё обрабатывается';
const okVoice: VoiceMessage = { file_id: 'f', duration: 30, mime_type: 'audio/ogg' };
let chatId = 0;

/** Sends the voice messages one after another in a new chat and returns the replies. */
const sendAll = async (...voices: VoiceMessage[]): Promise<string[]> => {
  chatId += 1;
  const sendMessage = vi.fn(async (_chatId: number, _text: string) => undefined);
  for (const voice of voices) {
    const msg = { chat: { id: chatId }, from: { id: 42 } };
    await handleVoiceMessage({ sendMessage } as never, msg as never, voice).catch(() => undefined);
  }
  return sendMessage.mock.calls.map(([, text]) => text);
};

describe('handleVoiceMessage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessions.countTodaySessions.mockResolvedValue(0);
  });

  it.each([
    ['too short', { ...okVoice, duration: 1 }],
    ['too long', { ...okVoice, duration: 1000 }],
    ['too big', { ...okVoice, file_size: 21 * 1024 * 1024 }],
    ['of a wrong type', { ...okVoice, mime_type: 'image/png' }],
  ])('accepts the next message after one that is %s', async (_name, voice) => {
    const replies = await sendAll(voice, voice);
    expect(replies).toHaveLength(2);
    expect(replies[1]).not.toContain(BUSY);
  });

  it('accepts the next message after the free limit reply, so a new Pro user can go on', async () => {
    sessions.countTodaySessions.mockResolvedValueOnce(2);
    const replies = await sendAll(okVoice, okVoice);
    expect(replies[0]).toContain('/pro');
    expect(replies[1]).not.toContain(BUSY);
  });

  it('accepts the next message after an error', async () => {
    sessions.countTodaySessions.mockRejectedValueOnce(new Error('db down'));
    callApi.mockRejectedValueOnce(new Error('Bad Gateway'));
    const replies = await sendAll(okVoice, okVoice, okVoice);
    expect(replies.some((text) => text.includes(BUSY))).toBe(false);
  });

  it('still refuses a second message while the first is processed', async () => {
    let finishCount: (count: number) => void = () => undefined;
    sessions.countTodaySessions.mockReturnValueOnce(
      new Promise((resolve) => {
        finishCount = resolve;
      }),
    );
    const sendMessage = vi.fn(async (_chatId: number, _text: string) => undefined);
    const msg = { chat: { id: -1 }, from: { id: 42 } } as never;
    const first = handleVoiceMessage({ sendMessage } as never, msg, okVoice);
    await handleVoiceMessage({ sendMessage } as never, msg, okVoice);
    expect(sendMessage.mock.calls[0]?.[1]).toContain(BUSY);
    finishCount(2);
    await first;
  });
});
