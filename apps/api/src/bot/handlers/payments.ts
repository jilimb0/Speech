import {
  type CreditResult,
  creditPremiumPayment,
  hasUnlimitedAccess,
  type PremiumPayment,
} from '@speech/sessions'; /* [UDPA-GUARD: sec-webhook-idempotency] */
import type { BotClient, Message } from '@tgwrapper/core';
import { log } from '../../log.js';
import { ALREADY_UNLIMITED_TEXT, checkInvoice, PREMIUM_CURRENCY } from '../../premium-plans.js';
import { getApiClient } from '../telegram-api.js';

const MAX_RETRY_DELAY_MS = 30_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Returns only once the payment is stored. Telegram treats an update as delivered when the
 * next getUpdates is sent, and polling waits for this handler, so a restart in the middle
 * gets the same payment again.
 */
async function creditWithRetry(payment: PremiumPayment): Promise<CreditResult> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await creditPremiumPayment(payment);
    } catch (err) {
      log.error({ err, chargeId: payment.chargeId, attempt }, 'Payment not stored, will retry');
      await sleep(Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS));
    }
  }
}

const readUserId = (from: unknown): number | undefined => (from as { id?: number } | undefined)?.id;

/** Returns the message for the payer when the payment must not go on, or null when it may. */
async function getCheckoutRefusal(query: Record<string, unknown>): Promise<string | null> {
  const invoice = checkInvoice(query);
  if (!invoice.ok) return 'Этот счёт устарел. Открой новый командой /pro.';

  const payerId = readUserId(query.from);
  if (!payerId || (invoice.telegramUserId ?? payerId) !== payerId) {
    return 'Этот счёт выставлен другому пользователю. Открой свой: напиши боту /pro в личном чате.';
  }
  try {
    return (await hasUnlimitedAccess(payerId)) ? ALREADY_UNLIMITED_TEXT : null;
  } catch (err) {
    log.error({ err }, 'Checkout refused: the database cannot store a payment');
    return 'Оплата сейчас недоступна. Попробуй чуть позже.';
  }
}

type ReadPayment = { ok: true; payment: PremiumPayment } | { ok: false; reason: string };

function readPayment(msg: Message): ReadPayment {
  const sp = msg.successful_payment as Record<string, unknown>;
  const invoice = checkInvoice(sp);
  if (!invoice.ok) return invoice;

  const chargeId = sp.telegram_payment_charge_id;
  const telegramUserId = invoice.telegramUserId ?? readUserId(msg.from);
  if (typeof chargeId !== 'string' || !chargeId || !Number.isSafeInteger(telegramUserId)) {
    return { ok: false, reason: 'no_charge_or_user' };
  }
  return {
    ok: true,
    payment: {
      chargeId,
      telegramUserId: Number(telegramUserId),
      period: invoice.plan.period,
      currency: PREMIUM_CURRENCY,
      totalAmount: invoice.plan.amount,
    },
  };
}

/**
 * Logs what the owner has to know and returns the text for the payer.
 * Checkout refuses both special cases, so they mean a payment approved before that or a race.
 */
function reportCredit(
  payment: PremiumPayment,
  result: CreditResult,
  payerId: number | undefined,
): string {
  const { chargeId, telegramUserId } = payment;
  if (result === 'no_effect') {
    log.error(
      { chargeId, payerId, creditedUserId: telegramUserId },
      'Payment had no effect: the user already has unlimited access, refund it',
    );
    return 'Оплата получена, но безлимитный доступ уже был, поэтому она ничего не добавила. Мы проверим платёж вручную.';
  }
  if (payerId !== telegramUserId) {
    log.error(
      { chargeId, payerId, creditedUserId: telegramUserId },
      'Payment credited to the user named in the invoice, not to the payer',
    );
    return 'Оплата получена. Счёт был выставлен на другого пользователя, поэтому Speech Pro получил он, а не ты. Мы проверим платёж вручную.';
  }
  log.info({ chargeId }, 'Payment credited');
  return '🎉 *Оплата получена! Подписка Speech Pro активирована.*\n\nТеперь у тебя безлимитный анализ речи и расширенные упражнения от ИИ-коуча.';
}

export function registerPaymentHandlers(bot: BotClient): void {
  const api = getApiClient();

  bot.on('update', async (update) => {
    const pq = (update as Record<string, unknown>).pre_checkout_query;
    if (pq && typeof pq === 'object' && pq !== null) {
      const id = (pq as Record<string, unknown>).id;
      if (typeof id === 'string') {
        const refusal = await getCheckoutRefusal(pq as Record<string, unknown>);
        log.info({ preCheckoutQueryId: id, refusal }, 'Pre-checkout query received');
        await api.callApiUnsafe('answerPreCheckoutQuery', {
          pre_checkout_query_id: id,
          ...(refusal ? { ok: false, error_message: refusal } : { ok: true }),
        });
      }
    }
  });

  bot.on('message', async (msg: Message) => {
    if (!msg.successful_payment) return;

    const read = readPayment(msg);
    if (!read.ok) {
      // The money is already taken: the owner refunds or credits it by hand (docs/runbook.md).
      const sp = msg.successful_payment as Record<string, unknown>;
      log.error(
        {
          chargeId: sp.telegram_payment_charge_id,
          currency: sp.currency,
          totalAmount: sp.total_amount,
          reason: read.reason,
        },
        'Payment not credited: it does not match a plan',
      );
      await bot.sendMessage(
        msg.chat.id,
        'Оплата получена, но не совпала с тарифом, поэтому подписка пока не включена. Мы проверим платёж вручную.',
      );
      return;
    }
    const { payment } = read;

    const result = await creditWithRetry(payment);
    if (result === 'duplicate') {
      log.info({ chargeId: payment.chargeId }, 'Duplicate successful_payment ignored');
      return;
    }
    const text = reportCredit(payment, result, readUserId(msg.from));

    try {
      await bot.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown' });
    } catch (err) {
      log.warn({ err, chargeId: payment.chargeId }, 'Payment credited, confirmation not sent');
    }
  });
}
