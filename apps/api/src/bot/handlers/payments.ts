import { upsertUser } from '@speech/sessions'; /* [UDPA-GUARD: sec-webhook-idempotency] */
import type { BotClient } from '@tgwrapper/core';
import { log } from '../../log.js';
import { getApiClient } from '../telegram-api.js';

const processedChargeIds = new Set<string>();

export function resetProcessedChargeIdsForTest(): void {
  processedChargeIds.clear();
}

export function registerPaymentHandlers(bot: BotClient): void {
  const api = getApiClient();

  bot.on('update', async (update) => {
    const pq = (update as Record<string, unknown>).pre_checkout_query;
    if (pq && typeof pq === 'object' && pq !== null) {
      const id = (pq as Record<string, unknown>).id;
      if (typeof id === 'string') {
        log.info({ preCheckoutQueryId: id }, 'Pre-checkout query received');
        await api.callApiUnsafe('answerPreCheckoutQuery', {
          pre_checkout_query_id: id,
          ok: true,
        });
      }
    }
  });

  bot.on('message', async (msg) => {
    const sp = (msg as Record<string, unknown>).successful_payment;
    if (sp && typeof sp === 'object' && sp !== null) {
      const chargeId = (sp as Record<string, unknown>).telegram_payment_charge_id;
      if (typeof chargeId === 'string' && chargeId.length > 0) {
        if (processedChargeIds.has(chargeId)) {
          log.info({ chargeId }, 'Duplicate successful_payment ignored');
          return;
        }
        processedChargeIds.add(chargeId);
      }

      const payload = (sp as Record<string, unknown>).invoice_payload;
      const currency = (sp as Record<string, unknown>).currency;
      const totalAmount = (sp as Record<string, unknown>).total_amount;

      log.info({ payload, currency, totalAmount }, 'Successful payment received');

      const match =
        typeof payload === 'string' ? payload.match(/^(?:premium|pro_user)_(\d+)_/) : null;
      if (match) {
        const telegramUserId = Number(match[1]);
        await upsertUser({
          telegramUserId,
          plan: 'premium',
        }).catch((err) => {
          log.error({ err, telegramUserId }, 'Failed to update user after payment');
        });
      }
    }
  });
}
