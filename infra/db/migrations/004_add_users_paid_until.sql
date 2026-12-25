-- End of the paid period. NULL on a premium user means no end date (paid before periods were stored).
ALTER TABLE users ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ;
