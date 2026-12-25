import type { BotClient } from '@tgwrapper/core';
import { registerInlineHandlers } from './handlers/inline.js';
import { registerPaymentHandlers } from './handlers/payments.js';
import { registerCallbackRouter } from './routers/callback-router.js';
import { registerMessageRouter } from './routers/message-router.js';

export function registerBotHandlers(bot: BotClient): void {
  // First: an error in an earlier handler would stop the update before the payment is stored.
  registerPaymentHandlers(bot);
  registerMessageRouter(bot);
  registerCallbackRouter(bot);
  registerInlineHandlers(bot);
}
