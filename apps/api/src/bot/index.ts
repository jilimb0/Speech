import type { BotClient } from '@tgwrapper/core';
import { createBotClient } from '@tgwrapper/core';
import { config } from '../config.js';
import { registerBotHandlers } from './register-handlers.js';
import { runPolling } from './run-polling.js';

export type { BotClient };

export async function createBot(): Promise<BotClient> {
  const bot = createBotClient({
    token: config.telegramBotToken,
    mode: 'polling',
    polling: {
      timeoutSeconds: 30,
      limit: 100,
      // By default the client skips updates older than 5 minutes, completed payments included.
      dropPendingUpdates: false,
    },
  });

  registerBotHandlers(bot);
  void runPolling(bot);

  return bot;
}
