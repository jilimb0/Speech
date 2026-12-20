CREATE TABLE IF NOT EXISTS payment_events (
  charge_id TEXT PRIMARY KEY,
  telegram_user_id BIGINT,
  currency TEXT,
  total_amount INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
