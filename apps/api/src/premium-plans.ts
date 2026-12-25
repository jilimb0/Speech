import type { PaidPeriod } from '@speech/sessions';
import { config } from './config.js';

// See .ai/adr/0003-premium-paid-period-and-payment-checks.md

export type PremiumPlanId = 'monthly' | 'vip';

export interface PremiumPlan {
  title: string;
  period: PaidPeriod;
  amount: number;
}

export const PREMIUM_CURRENCY = 'XTR';

/** The only source of prices: invoices are made from it and payments are checked against it. */
export const PREMIUM_PLANS: Record<PremiumPlanId, PremiumPlan> = {
  monthly: {
    title: 'Speech Pro (30 дней)',
    period: 'month',
    amount: config.premiumStarPrice || 50,
  },
  vip: { title: 'Speech VIP (1 год)', period: 'year', amount: 250 },
};

export const ALREADY_UNLIMITED_TEXT =
  'У тебя уже есть безлимитный доступ. Платить не нужно: покупка ничего не добавит.';

export function buildInvoicePayload(telegramUserId: number, planId: PremiumPlanId): string {
  return `premium_${telegramUserId}_${planId}_${Date.now()}`;
}

export type InvoiceCheck =
  /** telegramUserId is null when the payload does not name the buyer reliably. */
  | { ok: true; plan: PremiumPlan; telegramUserId: number | null }
  | { ok: false; reason: 'unknown_invoice' | 'wrong_currency' | 'wrong_amount' };

function readPayload(payload: unknown): { planId: PremiumPlanId; userId: number | null } | null {
  if (typeof payload !== 'string') return null;
  const match = payload.match(/^premium_(\d+)_(monthly|vip)_\d+$/);
  if (match) return { planId: match[2] as PremiumPlanId, userId: Number(match[1]) };
  // Older /pro invoices. Opened with the button, they carry the bot's own id.
  return /^pro_user_\d+_\d+$/.test(payload) ? { planId: 'monthly', userId: null } : null;
}

/** Checks a pre_checkout_query or a successful_payment against the plan it was issued for. */
export function checkInvoice(data: Record<string, unknown>): InvoiceCheck {
  const invoice = readPayload(data.invoice_payload);
  if (!invoice) return { ok: false, reason: 'unknown_invoice' };
  if (data.currency !== PREMIUM_CURRENCY) return { ok: false, reason: 'wrong_currency' };

  const plan = PREMIUM_PLANS[invoice.planId];
  if (data.total_amount !== plan.amount) return { ok: false, reason: 'wrong_amount' };
  return { ok: true, plan, telegramUserId: invoice.userId };
}
