import { getDb } from './db.js';

export interface PaymentEventMeta {
  telegramUserId?: number | undefined;
  currency?: string | undefined;
  totalAmount?: number | undefined;
}

let tableEnsured = false;

/**
 * Claims a Telegram payment charge_id idempotently in Postgres.
 * Returns true if this charge_id was not seen before, false if duplicate.
 */
export async function recordProcessedCharge(
  chargeId: string,
  meta?: PaymentEventMeta,
): Promise<boolean> {
  const sql = getDb();

  if (!tableEnsured) {
    await sql`
      CREATE TABLE IF NOT EXISTS payment_events (
        charge_id TEXT PRIMARY KEY,
        telegram_user_id BIGINT,
        currency TEXT,
        total_amount INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    tableEnsured = true;
  }

  const rows = await sql<{ charge_id: string }[]>`
    INSERT INTO payment_events (charge_id, telegram_user_id, currency, total_amount)
    VALUES (
      ${chargeId},
      ${meta?.telegramUserId ?? null},
      ${meta?.currency ?? null},
      ${meta?.totalAmount ?? null}
    )
    ON CONFLICT (charge_id) DO NOTHING
    RETURNING charge_id
  `;

  return rows.length > 0;
}
