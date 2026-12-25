import { beforeEach, describe, expect, it, vi } from 'vitest';

const { credit, hasUnlimitedAccess, updateUserPlan, credited, callApi } = vi.hoisted(() => {
  const credited = new Map<string, number>();
  return {
    callApi: vi.fn(async (_method: string, _params: Record<string, unknown>) => undefined),
    credited,
    credit: vi.fn(),
    hasUnlimitedAccess: vi.fn(async (_id: number) => false),
    updateUserPlan: vi.fn(async () => undefined),
  };
});

vi.mock('@speech/sessions', () => ({
  creditPremiumPayment: credit,
  hasUnlimitedAccess,
  updateUserPlan,
  upsertUser: vi.fn(async () => undefined),
}));

vi.mock('./voice.js', () => ({ handleVoiceMessage: vi.fn() }));

vi.mock('../../config.js', () => ({
  config: { webAppUrl: 'https://app.example', premiumStarPrice: 60 },
}));

vi.mock('../../log.js', () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

vi.mock('../telegram-api.js', () => ({
  getApiClient: () => ({ callApiUnsafe: callApi }),
}));

import { log } from '../../log.js';
import { registerBotHandlers } from '../register-handlers.js';

type Handler = (arg: unknown) => Promise<void>;

/** Runs handlers in registration order and stops at the first error, as @tgwrapper/core does. */
const createFakeBot = () => {
  const handlers: Handler[] = [];
  const updateHandlers: Handler[] = [];
  const sendMessage = vi.fn(async (_chatId: number, _text: string) => undefined);
  registerBotHandlers({
    sendMessage,
    on: (event: string, fn: Handler) => {
      if (event === 'message') handlers.push(fn);
      if (event === 'update') updateHandlers.push(fn);
    },
  } as never);
  const deliver = async (message: unknown): Promise<void> => {
    for (const handler of handlers) await handler(message);
  };
  const preCheckout = async (query: Record<string, unknown>): Promise<unknown> => {
    for (const handler of updateHandlers) await handler({ pre_checkout_query: query });
    return callApi.mock.calls.find(([method]) => method === 'answerPreCheckoutQuery')?.[1];
  };
  return { deliver, preCheckout, sendMessage };
};

const payment = (chargeId: string | undefined, overrides: Record<string, unknown> = {}) => ({
  chat: { id: 42 },
  from: { id: 42 },
  successful_payment: {
    telegram_payment_charge_id: chargeId,
    invoice_payload: 'premium_42_monthly_1700000000',
    currency: 'XTR',
    total_amount: 60,
    ...overrides,
  },
});

describe('speech payment handling', () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    credited.clear();
    credit.mockReset();
    credit.mockImplementation(async (p: { chargeId: string; telegramUserId: number }) => {
      if (credited.has(p.chargeId)) return 'duplicate';
      credited.set(p.chargeId, p.telegramUserId);
      return 'credited';
    });
  });

  it('credits a charge delivered twice only once, also after a restart', async () => {
    await createFakeBot().deliver(payment('tg_charge_123'));
    const restarted = createFakeBot();
    await restarted.deliver(payment('tg_charge_123'));

    expect(credit).toHaveBeenCalledTimes(2);
    expect(credit).toHaveBeenCalledWith({
      chargeId: 'tg_charge_123',
      telegramUserId: 42,
      period: 'month',
      currency: 'XTR',
      totalAmount: 60,
    });
    expect([...credited]).toEqual([['tg_charge_123', 42]]);
    expect(restarted.sendMessage).not.toHaveBeenCalled();
  });

  it('has no second upgrade path that skips the charge check', async () => {
    await createFakeBot().deliver(payment('tg_charge_124'));
    expect(updateUserPlan).not.toHaveBeenCalled();
  });

  it('keeps the update open and retries until the payment is stored', async () => {
    vi.useFakeTimers();
    credit.mockRejectedValueOnce(new Error('db down')).mockRejectedValueOnce(new Error('db down'));
    const bot = createFakeBot();
    let finished = false;
    const delivery = bot.deliver(payment('tg_charge_125')).then(() => {
      finished = true;
    });

    await vi.advanceTimersByTimeAsync(500);
    expect(finished).toBe(false);
    expect(bot.sendMessage).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);
    await delivery;
    expect([...credited]).toEqual([['tg_charge_125', 42]]);
    expect(bot.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps the credit when the confirmation cannot be sent', async () => {
    const bot = createFakeBot();
    bot.sendMessage.mockRejectedValue(new Error('Bad Gateway'));
    await expect(bot.deliver(payment('tg_charge_126'))).resolves.toBeUndefined();
    expect(credited.has('tg_charge_126')).toBe(true);
  });

  it('gives a year for the yearly plan', async () => {
    await createFakeBot().deliver(
      payment('tg_charge_127', { invoice_payload: 'premium_42_vip_1700000000', total_amount: 250 }),
    );
    expect(credit).toHaveBeenCalledWith(expect.objectContaining({ period: 'year' }));
  });

  it('credits the payer of an older /pro invoice, whose payload could name the bot', async () => {
    await createFakeBot().deliver(
      payment('tg_charge_128', { invoice_payload: 'pro_user_777_1700000000' }),
    );
    expect(credited.get('tg_charge_128')).toBe(42);
  });

  it.each([
    ['a lower amount', { total_amount: 1 }],
    ['the monthly amount for the yearly plan', { invoice_payload: 'premium_42_vip_1700000000' }],
    ['another currency', { currency: 'USD' }],
    ['an unknown invoice', { invoice_payload: 'unknown' }],
  ])('does not credit %s, tells the payer, and reports the charge', async (_name, overrides) => {
    const bot = createFakeBot();
    await bot.deliver(payment('tg_charge_129', overrides));

    expect(credit).not.toHaveBeenCalled();
    expect(bot.sendMessage).toHaveBeenCalledTimes(1);
    expect(bot.sendMessage.mock.calls[0]?.[1]).not.toContain('активирована');
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ chargeId: 'tg_charge_129' }),
      expect.any(String),
    );
  });
});

describe('payment by someone else or without effect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    credit.mockReset();
  });

  it('credits the person named in the invoice, tells the payer so, and reports it', async () => {
    credit.mockResolvedValue('credited');
    const bot = createFakeBot();
    await bot.deliver({ ...payment('tg_charge_130'), from: { id: 99 } });

    expect(credit).toHaveBeenCalledWith(expect.objectContaining({ telegramUserId: 42 }));
    expect(bot.sendMessage).toHaveBeenCalledTimes(1);
    const text = bot.sendMessage.mock.calls[0]?.[1];
    expect(text).toContain('другого пользователя');
    expect(text).not.toContain('у тебя');
    expect(log.error).toHaveBeenCalledWith(
      { chargeId: 'tg_charge_130', payerId: 99, creditedUserId: 42 },
      expect.any(String),
    );
  });

  it('reports a payment that changed nothing and does not call it an activation', async () => {
    credit.mockResolvedValue('no_effect');
    const bot = createFakeBot();
    await bot.deliver(payment('tg_charge_131'));

    expect(bot.sendMessage).toHaveBeenCalledTimes(1);
    expect(bot.sendMessage.mock.calls[0]?.[1]).not.toContain('активирована');
    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ chargeId: 'tg_charge_131' }),
      expect.any(String),
    );
  });
});

describe('pre-checkout', () => {
  beforeEach(() => vi.clearAllMocks());

  const query = {
    id: 'pq',
    from: { id: 42 },
    currency: 'XTR',
    total_amount: 60,
    invoice_payload: 'premium_42_monthly_1700000000',
  };

  it('accepts an invoice that matches its plan', async () => {
    expect(await createFakeBot().preCheckout(query)).toEqual({
      pre_checkout_query_id: 'pq',
      ok: true,
    });
  });

  it.each([
    ['amount', { total_amount: 50 }],
    ['currency', { currency: 'USD' }],
    ['payload', { invoice_payload: 'unknown' }],
    ['payer', { from: { id: 99 } }],
  ])('refuses a wrong %s before any money is taken', async (_name, overrides) => {
    expect(await createFakeBot().preCheckout({ ...query, ...overrides })).toEqual({
      pre_checkout_query_id: 'pq',
      ok: false,
      error_message: expect.any(String),
    });
  });
});

describe('pre-checkout for a user who cannot use Pro', () => {
  beforeEach(() => vi.clearAllMocks());

  const query = {
    id: 'pq',
    from: { id: 42 },
    currency: 'XTR',
    total_amount: 60,
    invoice_payload: 'premium_42_monthly_1700000000',
  };

  it('refuses when access is already unlimited', async () => {
    hasUnlimitedAccess.mockResolvedValueOnce(true);
    expect(await createFakeBot().preCheckout(query)).toMatchObject({
      ok: false,
      error_message: expect.stringContaining('уже'),
    });
    expect(hasUnlimitedAccess).toHaveBeenCalledWith(42);
  });

  it('checks the payer of an older /pro invoice', async () => {
    hasUnlimitedAccess.mockResolvedValueOnce(true);
    const old = { ...query, invoice_payload: 'pro_user_777_1700000000' };
    expect(await createFakeBot().preCheckout(old)).toMatchObject({ ok: false });
    expect(hasUnlimitedAccess).toHaveBeenCalledWith(42);
  });

  it('refuses when the database cannot answer, because it could not store the payment', async () => {
    hasUnlimitedAccess.mockRejectedValueOnce(new Error('db down'));
    expect(await createFakeBot().preCheckout(query)).toMatchObject({ ok: false });
  });
});

describe('/pro invoice', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is not sent to a user whose access is already unlimited', async () => {
    hasUnlimitedAccess.mockResolvedValueOnce(true);
    const bot = createFakeBot();
    await bot.deliver({ chat: { id: 42 }, from: { id: 42 }, text: '/pro' });
    expect(callApi.mock.calls.some(([method]) => method === 'sendInvoice')).toBe(false);
    expect(bot.sendMessage.mock.calls[0]?.[1]).toContain('уже');
  });

  it('names the person who pressed the button, not the bot, and passes its own checkout', async () => {
    const { registerCallbackRouter } = await import('../routers/callback-router.js');
    let press: Handler = async () => undefined;
    registerCallbackRouter({
      sendMessage: vi.fn(),
      answerCallbackQuery: vi.fn(),
      on: (event: string, fn: Handler) => {
        if (event === 'callback_query') press = fn;
      },
    } as never);
    await press({
      id: 'cb',
      data: 'buy_pro',
      from: { id: 42 },
      message: { chat: { id: 42 }, from: { id: 777, is_bot: true } },
    });

    const invoice = callApi.mock.calls.find(([method]) => method === 'sendInvoice')?.[1] as {
      payload: string;
      currency: string;
      prices: { amount: number }[];
    };
    expect(invoice.payload).toMatch(/^premium_42_monthly_/);
    expect(invoice.prices[0]?.amount).toBe(60);
    expect(
      await createFakeBot().preCheckout({
        id: 'pq',
        from: { id: 42 },
        currency: invoice.currency,
        total_amount: invoice.prices[0]?.amount,
        invoice_payload: invoice.payload,
      }),
    ).toMatchObject({ ok: true });
  });
});
