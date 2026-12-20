import {
  type PaymentEventMeta,
  recordProcessedCharge,
  upsertUser,
} from '@speech/sessions'; /* [UDPA-GUARD: sec-webhook-idempotency] */
import type { BotClient } from '@tgwrapper/core';
import { log } from '../../log.js';
import { getApiClient } from '../telegram-api.js';

const processedChargeIds = new Set<string>();

export interface PaymentChargeStore {
  tryClaim(chargeId: string, meta?: PaymentEventMeta): Promise<boolean>;
}

export interface PaymentHandlerOptions {
  chargeStore?: PaymentChargeStore;
}

const defaultChargeStore: PaymentChargeStore = {
  async tryClaim(chargeId: string, meta?: PaymentEventMeta): Promise<boolean> {
    if (process.env.DATABASE_URL) {
      return recordProcessedCharge(chargeId, meta);
    }
    if (processedChargeIds.has(chargeId)) {
      return false;
    }
    processedChargeIds.add(chargeId);
    return true;
  },
};

export function resetProcessedChargeIdsForTest(): void {
  processedChargeIds.clear();
}

export function registerPaymentHandlers(bot: BotClient, options?: PaymentHandlerOptions): void {
  const api = getApiClient();
  const chargeStore = options?.chargeStore ?? defaultChargeStore;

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
      const spRecord = sp as Record<string, unknown>;
      const chargeId = spRecord.telegram_payment_charge_id;
      const payload = spRecord.invoice_payload;
      const currency = typeof spRecord.currency === 'string' ? spRecord.currency : undefined;
      const totalAmount =
        typeof spRecord.total_amount === 'number' ? spRecord.total_amount : undefined;

      const match =
        typeof payload === 'string' ? payload.match(/^(?:premium|pro_user)_(\d+)_/) : null;
      const telegramUserId = match ? Number(match[1]) : undefined;

      if (typeof chargeId === 'string' && chargeId.length > 0) {
        const claimed = await chargeStore.tryClaim(chargeId, {
          telegramUserId,
          currency,
          totalAmount,
        });
        if (!claimed) {
          log.info({ chargeId }, 'Duplicate successful_payment ignored');
          return;
        }
      }

      log.info({ payload, currency, totalAmount }, 'Successful payment received');

      if (telegramUserId !== undefined) {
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
