import { describe, expect, it, vi } from 'vitest';

vi.mock('../log.js', () => ({ log: { info: vi.fn(), error: vi.fn() } }));

import { runPolling } from './run-polling.js';

describe('runPolling', () => {
  it('starts polling again after an error, so queued updates are still read', async () => {
    vi.useFakeTimers();
    const start = vi
      .fn(async () => undefined)
      .mockRejectedValueOnce(new Error('Bad Gateway'))
      .mockRejectedValueOnce(new Error('Bad Gateway'));

    const polling = runPolling({ start });
    await vi.advanceTimersByTimeAsync(60_000);
    await polling;

    expect(start).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
