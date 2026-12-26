import { beforeEach, describe, expect, it, vi } from 'vitest';

const { handleVoiceMessage, log } = vi.hoisted(() => ({
  handleVoiceMessage: vi.fn(),
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@speech/sessions', () => ({ upsertUser: vi.fn(async () => ({ id: 'u1' })) }));
vi.mock('../handlers/commands.js', () => ({
  handleHelp: vi.fn(),
  handleHistory: vi.fn(),
  handlePro: vi.fn(),
  handleStart: vi.fn(),
}));
vi.mock('../handlers/voice.js', () => ({ handleVoiceMessage }));
vi.mock('../../log.js', () => ({ log }));

import { registerMessageRouter } from './message-router.js';

const voiceMessage = { chat: { id: 5 }, from: { id: 42 }, voice: { file_id: 'f', duration: 60 } };

const getMessageHandler = (): ((msg: unknown) => Promise<void>) => {
  const on = vi.fn();
  registerMessageRouter({ on, sendMessage: vi.fn() } as never);
  return on.mock.calls[0]?.[1];
};

describe('message router', () => {
  beforeEach(() => vi.clearAllMocks());

  it('does not make other updates, such as payments, wait for a voice message', async () => {
    handleVoiceMessage.mockReturnValue(new Promise(() => {}));
    const outcome = await Promise.race([
      getMessageHandler()(voiceMessage).then(() => 'free'),
      new Promise((resolve) => setTimeout(resolve, 200, 'blocked')),
    ]);
    expect(handleVoiceMessage).toHaveBeenCalledTimes(1);
    expect(outcome).toBe('free');
  });

  it('logs an error of the voice handler instead of losing it', async () => {
    const err = new Error('Bad Gateway');
    handleVoiceMessage.mockRejectedValue(err);
    await getMessageHandler()(voiceMessage);
    await vi.waitFor(() => expect(log.error).toHaveBeenCalledWith({ err }, expect.any(String)));
  });
});
