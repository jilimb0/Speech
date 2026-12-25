import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type StoredUser = { plan: string; paid_until: Date | null };

const { state, sql } = vi.hoisted(() => {
  const state = {
    charges: new Set<unknown>(),
    users: new Map<unknown, StoredUser>(),
    failUpgrade: false,
    schemaReady: false,
    ddl: [] as string[],
  };
  const querySchema = (text: string): Row[] => {
    if (text.includes('pg_attribute')) return [{ ready: state.schemaReady }];
    state.ddl.push(text);
    return [];
  };
  const storeCharge = (chargeId: unknown): Row[] => {
    if (state.charges.has(chargeId)) return [];
    state.charges.add(chargeId);
    return [{ charge_id: chargeId }];
  };
  const query = async (strings: TemplateStringsArray, ...values: unknown[]): Promise<Row[]> => {
    const text = strings.join('?');
    if (/pg_attribute|CREATE|ALTER/.test(text)) return querySchema(text);
    if (text.includes('SELECT * FROM users')) {
      return [state.users.get(values[0])].filter((user) => user !== undefined);
    }
    if (text.includes('INSERT INTO payment_events')) return storeCharge(values[0]);
    if (text.includes('INSERT INTO users')) {
      const user = state.users.get(values[0]) ?? { plan: 'free', paid_until: null };
      state.users.set(values[0], user);
      return [user];
    }
    if (text.includes('UPDATE users')) {
      if (state.failUpgrade) throw new Error('connection lost');
      const [plan, paidUntil, id] = values as [string, Date | null, number];
      state.users.set(id, { plan, paid_until: paidUntil });
    }
    return [];
  };
  /** Like Postgres: a callback that throws leaves nothing behind. */
  const begin = async (run: (tx: typeof query) => Promise<unknown>): Promise<unknown> => {
    const before = { charges: new Set(state.charges), users: new Map(state.users) };
    try {
      return await run(query);
    } catch (error) {
      Object.assign(state, before);
      throw error;
    }
  };
  return { state, sql: Object.assign(query, { begin }) };
});

vi.mock('../src/db.js', () => ({ getDb: () => sql }));

import { creditPremiumPayment, hasUnlimitedAccess } from '../src/payment-events.js';

const NOW = new Date('2027-01-10T12:00:00Z');

const payment = {
  chargeId: 'charge_1',
  telegramUserId: 42,
  period: 'month' as const,
  currency: 'XTR',
  totalAmount: 50,
};

describe('creditPremiumPayment', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    state.charges = new Set();
    state.users = new Map();
    state.failUpgrade = false;
  });

  it('gives 30 days once per charge', async () => {
    expect(await creditPremiumPayment(payment)).toBe('credited');
    expect(await creditPremiumPayment(payment)).toBe('duplicate');
    expect(state.users.get(42)).toEqual({
      plan: 'premium',
      paid_until: new Date('2027-02-09T12:00:00Z'),
    });
  });

  it('gives a calendar year for the yearly plan', async () => {
    await creditPremiumPayment({ ...payment, period: 'year' });
    expect(state.users.get(42)?.paid_until).toEqual(new Date('2028-01-10T12:00:00Z'));
  });

  it('adds an early renewal to the current end', async () => {
    state.users.set(42, { plan: 'premium', paid_until: new Date('2027-01-20T00:00:00Z') });
    await creditPremiumPayment(payment);
    expect(state.users.get(42)?.paid_until).toEqual(new Date('2027-02-19T00:00:00Z'));
  });

  it('counts a late renewal from now', async () => {
    state.users.set(42, { plan: 'premium', paid_until: new Date('2026-12-01T00:00:00Z') });
    await creditPremiumPayment(payment);
    expect(state.users.get(42)?.paid_until).toEqual(new Date('2027-02-09T12:00:00Z'));
  });

  it('does not put an end date on premium that has none', async () => {
    state.users.set(42, { plan: 'premium', paid_until: null });
    expect(await creditPremiumPayment(payment)).toBe('no_effect');
    expect(state.users.get(42)).toEqual({ plan: 'premium', paid_until: null });
  });

  it('keeps early access and stores the paid period next to it', async () => {
    state.users.set(42, { plan: 'early_access', paid_until: null });
    expect(await creditPremiumPayment(payment)).toBe('no_effect');
    expect(state.users.get(42)).toEqual({
      plan: 'early_access',
      paid_until: new Date('2027-02-09T12:00:00Z'),
    });
  });

  it('does not remember the charge when the upgrade fails, so a retry credits it', async () => {
    state.failUpgrade = true;
    await expect(creditPremiumPayment(payment)).rejects.toThrow('connection lost');
    expect(state.charges.size).toBe(0);

    state.failUpgrade = false;
    expect(await creditPremiumPayment(payment)).toBe('credited');
    expect(state.users.get(42)?.plan).toBe('premium');
  });
});

describe('payment schema', () => {
  beforeEach(() => {
    vi.resetModules();
    state.charges = new Set();
    state.users = new Map();
    state.ddl = [];
  });

  it('is left alone when it exists, so the database user need not own the tables', async () => {
    state.schemaReady = true;
    const fresh = await import('../src/payment-events.js');
    await fresh.creditPremiumPayment(payment);
    expect(state.ddl).toEqual([]);
  });

  it('is created before a payment is accepted when it is missing', async () => {
    state.schemaReady = false;
    const fresh = await import('../src/payment-events.js');
    await fresh.hasUnlimitedAccess(42);
    expect(state.ddl).toHaveLength(2);
  });
});

describe('hasUnlimitedAccess', () => {
  it.each([
    ['premium without an end date', { plan: 'premium', paid_until: null }, true],
    ['early access', { plan: 'early_access', paid_until: null }, true],
    ['premium with an end date', { plan: 'premium', paid_until: new Date() }, false],
    ['free', { plan: 'free', paid_until: null }, false],
  ])('%s', async (_name, user, expected) => {
    state.users = new Map([[42, user]]);
    expect(await hasUnlimitedAccess(42)).toBe(expected);
  });

  it('is false for a new user', async () => {
    state.users = new Map();
    expect(await hasUnlimitedAccess(42)).toBe(false);
  });
});
