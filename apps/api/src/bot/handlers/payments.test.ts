import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockUpsertUser } = vi.hoisted(() => ({
  mockUpsertUser: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@speech/sessions', () => ({
  upsertUser: mockUpsertUser,
  recordProcessedCharge: vi.fn().mockResolvedValue(true),
}));

vi.mock('../../log.js', () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('../telegram-api.js', () => ({
  getApiClient: () => ({
    callApiUnsafe: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { registerPaymentHandlers, resetProcessedChargeIdsForTest } from './payments.js';

describe('speech payment handler idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetProcessedChargeIdsForTest();
  });

  it('deduplicates successful_payment by telegram_payment_charge_id', async () => {
    const handlers: Record<string, (arg: unknown) => Promise<void>> = {};
    const fakeBot = {
      on: (event: string, fn: (arg: unknown) => Promise<void>) => {
        handlers[event] = fn;
      },
    };

    registerPaymentHandlers(fakeBot as never);
    const msg = {
      successful_payment: {
        telegram_payment_charge_id: 'tg_charge_123',
        invoice_payload: 'premium_42_1700000000',
        currency: 'XTR',
        total_amount: 100,
      },
    };

    await handlers.message?.(msg);
    await handlers.message?.(msg);

    expect(mockUpsertUser).toHaveBeenCalledTimes(1);
    expect(mockUpsertUser).toHaveBeenCalledWith({
      telegramUserId: 42,
      plan: 'premium',
    });
  });

  it('delegates idempotency to injected persistent chargeStore across restarts', async () => {
    const claimed = new Set<string>();
    const chargeStore = {
      tryClaim: vi.fn(async (chargeId: string) => {
        if (claimed.has(chargeId)) return false;
        claimed.add(chargeId);
        return true;
      }),
    };

    const handlersA: Record<string, (arg: unknown) => Promise<void>> = {};
    registerPaymentHandlers(
      {
        on: (event: string, fn: (arg: unknown) => Promise<void>) => {
          handlersA[event] = fn;
        },
      } as never,
      { chargeStore },
    );

    const handlersB: Record<string, (arg: unknown) => Promise<void>> = {};
    registerPaymentHandlers(
      {
        on: (event: string, fn: (arg: unknown) => Promise<void>) => {
          handlersB[event] = fn;
        },
      } as never,
      { chargeStore },
    );

    const msg = {
      successful_payment: {
        telegram_payment_charge_id: 'tg_charge_persisted_1',
        invoice_payload: 'premium_99_1700000000',
        currency: 'XTR',
        total_amount: 50,
      },
    };

    await handlersA.message?.(msg);
    await handlersB.message?.(msg);

    expect(chargeStore.tryClaim).toHaveBeenCalledTimes(2);
    expect(mockUpsertUser).toHaveBeenCalledTimes(1);
  });
});
