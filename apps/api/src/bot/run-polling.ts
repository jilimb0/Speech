import type { BotClient } from '@tgwrapper/core';
import { log } from '../log.js';

const MAX_RESTART_DELAY_MS = 30_000;

/**
 * The client stops polling for good after any handler or network error. Start it again:
 * otherwise a payment waits in the Telegram queue, which is kept for 24 hours only.
 */
export async function runPolling(bot: Pick<BotClient, 'start'>): Promise<void> {
  for (let failures = 0; ; failures += 1) {
    const startedAt = Date.now();
    try {
      await bot.start();
      return;
    } catch (err) {
      if (Date.now() - startedAt > MAX_RESTART_DELAY_MS) failures = 0;
      log.error({ err }, 'Bot polling failed, restarting');
      const delay = Math.min(1000 * 2 ** failures, MAX_RESTART_DELAY_MS);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
