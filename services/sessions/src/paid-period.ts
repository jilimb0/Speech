import type { Plan } from '@speech/shared';

// See .ai/adr/0003-premium-paid-period-and-payment-checks.md

export type PaidPeriod = 'month' | 'year';

export interface Subscription {
  plan: Plan;
  /** null on a premium user: no end date. */
  paidUntil: Date | null;
}

function addPeriod(from: Date, period: PaidPeriod): Date {
  const end = new Date(from);
  if (period === 'year') end.setUTCFullYear(end.getUTCFullYear() + 1);
  else end.setUTCDate(end.getUTCDate() + 30);
  return end;
}

/** The plan the user has right now: premium ends at paidUntil. */
export function getEffectivePlan({ plan, paidUntil }: Subscription, now: Date): Plan {
  return plan === 'premium' && paidUntil && paidUntil <= now ? 'free' : plan;
}

/** Access that a payment would not improve: early access, and premium without an end date. */
export function isUnlimited({ plan, paidUntil }: Subscription): boolean {
  return plan === 'early_access' || (plan === 'premium' && !paidUntil);
}

/** Adds a paid period to the later of now and the current end. */
export function extendSubscription(
  current: Subscription,
  period: PaidPeriod,
  now: Date,
): Subscription {
  // Putting an end date on unlimited premium would take something away from a paying user.
  if (current.plan === 'premium' && !current.paidUntil) return current;

  const from = current.paidUntil && current.paidUntil > now ? current.paidUntil : now;
  return {
    plan: current.plan === 'early_access' ? 'early_access' : 'premium',
    paidUntil: addPeriod(from, period),
  };
}
