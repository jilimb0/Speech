import { describe, expect, it, vi } from 'vitest';

const mockSql = vi.fn();

vi.mock('../src/db.js', () => ({
  getDb: vi.fn(() => mockSql),
}));

import {
  getUserById,
  getUserByTelegramId,
  updateUserPlan,
  upsertUser,
} from '../src/user-service.js';

describe('getUserByTelegramId', () => {
  it('returns null when user not found', async () => {
    mockSql.mockResolvedValueOnce([]);
    expect(await getUserByTelegramId(12345)).toBeNull();
  });

  it('returns user when found', async () => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'u1',
        telegram_user_id: 12345,
        username: 'test',
        first_name: 'Test',
        plan: 'free',
        first_seen_at: new Date(),
        last_seen_at: new Date(),
        custom_filler_list: [],
      },
    ]);
    const user = await getUserByTelegramId(12345);
    expect(user).not.toBeNull();
    expect(user?.telegramUserId).toBe(12345);
  });
});

describe('paid period', () => {
  const readPlan = async (plan: string, paidUntil: Date | null | undefined): Promise<unknown> => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'u1',
        telegram_user_id: 12345,
        username: null,
        first_name: null,
        plan,
        paid_until: paidUntil,
        first_seen_at: new Date(),
        last_seen_at: new Date(),
        custom_filler_list: [],
      },
    ]);
    return (await getUserByTelegramId(12345))?.plan;
  };
  const past = new Date(Date.now() - 1000);
  const future = new Date(Date.now() + 60_000);

  it('ends premium at paid_until', async () => {
    expect(await readPlan('premium', future)).toBe('premium');
    expect(await readPlan('premium', past)).toBe('free');
  });

  it('keeps premium that has no end date', async () => {
    expect(await readPlan('premium', null)).toBe('premium');
    expect(await readPlan('premium', undefined)).toBe('premium');
  });

  it('does not end early access', async () => {
    expect(await readPlan('early_access', past)).toBe('early_access');
  });
});

describe('getUserById', () => {
  it('returns null for non-existent user', async () => {
    mockSql.mockResolvedValueOnce([]);
    expect(await getUserById('nonexistent')).toBeNull();
  });
});

describe('upsertUser', () => {
  it('creates a new user', async () => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'new-u1',
        telegram_user_id: 999,
        username: 'newuser',
        first_name: 'New',
        plan: 'free',
        first_seen_at: new Date(),
        last_seen_at: new Date(),
        custom_filler_list: [],
      },
    ]);
    const user = await upsertUser({ telegramUserId: 999, username: 'newuser', firstName: 'New' });
    expect(user.telegramUserId).toBe(999);
    expect(user.plan).toBe('free');
  });

  it('upgrades user to premium', async () => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'u1',
        telegram_user_id: 888,
        username: 'test',
        first_name: 'Test',
        plan: 'premium',
        first_seen_at: new Date(),
        last_seen_at: new Date(),
        custom_filler_list: [],
      },
    ]);
    const user = await upsertUser({ telegramUserId: 888, plan: 'premium' });
    expect(user.plan).toBe('premium');
  });
});

describe('updateUserPlan', () => {
  it('updates plan to premium', async () => {
    mockSql.mockResolvedValueOnce([
      {
        id: 'u1',
        telegram_user_id: 12345,
        username: 'test',
        first_name: 'Test',
        plan: 'premium',
        first_seen_at: new Date(),
        last_seen_at: new Date(),
        custom_filler_list: [],
      },
    ]);
    const user = await updateUserPlan(12345, 'premium');
    expect(user.plan).toBe('premium');
  });

  it('throws when user not found', async () => {
    mockSql.mockResolvedValueOnce([]);
    await expect(updateUserPlan(99999, 'premium')).rejects.toThrow(
      'User with telegram ID 99999 not found',
    );
  });
});
