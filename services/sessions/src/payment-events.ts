import type { Plan } from '@speech/shared';
import { getDb } from './db.js';
import { extendSubscription, isUnlimited, type PaidPeriod } from './paid-period.js';

export interface PremiumPayment {
  chargeId: string;
  telegramUserId: number;
  period: PaidPeriod;
  currency?: string | undefined;
  totalAmount?: number | undefined;
}

/** no_effect: stored, but the user already had unlimited access, so the owner should refund it. */
export type CreditResult = 'credited' | 'duplicate' | 'no_effect';

let schemaEnsured = false;

/**
 * Migrations run only when the database is first created, so older databases are completed here.
 * Looks first: IF NOT EXISTS still needs CREATE on the schema and ownership of users.
 */
async function ensurePaymentSchema(): Promise<void> {
  if (schemaEnsured) return;
  const sql = getDb();

  const [row] = await sql<{ ready: boolean }[]>`
    SELECT to_regclass('payment_events') IS NOT NULL AND EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('users') AND attname = 'paid_until' AND NOT attisdropped
    ) AS ready
  `;
  if (!row?.ready) {
    await sql`
      CREATE TABLE IF NOT EXISTS payment_events (
        charge_id TEXT PRIMARY KEY,
        telegram_user_id BIGINT,
        currency TEXT,
        total_amount INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ`;
  }
  schemaEnsured = true;
}

/**
 * Asked before money is taken. Throws when the database could not store a payment either,
 * so the caller must refuse the payment then.
 */
export async function hasUnlimitedAccess(telegramUserId: number): Promise<boolean> {
  await ensurePaymentSchema();
  const [user] = await getDb()<{ plan: Plan; paid_until: Date | null }[]>`
    SELECT * FROM users WHERE telegram_user_id = ${telegramUserId}
  `;
  return user ? isUnlimited({ plan: user.plan, paidUntil: user.paid_until }) : false;
}

/**
 * Stores the charge and extends the paid period in one transaction, so a failure leaves neither
 * and the payment can be tried again.
 */
export async function creditPremiumPayment(payment: PremiumPayment): Promise<CreditResult> {
  await ensurePaymentSchema();
  const sql = getDb();

  return sql.begin(async (tx) => {
    const rows = await tx<{ charge_id: string }[]>`
      INSERT INTO payment_events (charge_id, telegram_user_id, currency, total_amount)
      VALUES (
        ${payment.chargeId},
        ${payment.telegramUserId},
        ${payment.currency ?? null},
        ${payment.totalAmount ?? null}
      )
      ON CONFLICT (charge_id) DO NOTHING
      RETURNING charge_id
    `;
    if (rows.length === 0) return 'duplicate';

    // Also locks the row, so two payments at once add up.
    const [user] = await tx<{ plan: Plan; paid_until: Date | null }[]>`
      INSERT INTO users (telegram_user_id)
      VALUES (${payment.telegramUserId})
      ON CONFLICT (telegram_user_id) DO UPDATE SET last_seen_at = NOW()
      RETURNING plan, paid_until
    `;
    if (!user) throw new Error('Failed to upsert the paying user');

    const current = { plan: user.plan, paidUntil: user.paid_until };
    const next = extendSubscription(current, payment.period, new Date());
    await tx`
      UPDATE users SET plan = ${next.plan}, paid_until = ${next.paidUntil}
      WHERE telegram_user_id = ${payment.telegramUserId}
    `;
    return isUnlimited(current) ? 'no_effect' : 'credited';
  });
}
