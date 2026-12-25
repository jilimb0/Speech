import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { hasUnlimitedAccess, callApi } = vi.hoisted(() => ({
  hasUnlimitedAccess: vi.fn(async () => false),
  callApi: vi.fn(async () => ({ result: 'https://t.me/$link' })),
}));

vi.mock('@speech/sessions', () => ({ hasUnlimitedAccess }));
vi.mock('../../config.js', () => ({ config: { premiumStarPrice: 60 } }));
vi.mock('../../bot/telegram-api.js', () => ({
  getApiClient: () => ({ callApiUnsafe: callApi }),
}));

import { paymentRoutes } from '../payments.js';

const createApp = async () => {
  const app = Fastify();
  app.addHook('onRequest', async (request) => {
    request.telegramUserId = 42;
  });
  await app.register(paymentRoutes);
  return app;
};

describe('payment routes', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns the prices that invoices are made with', async () => {
    const app = await createApp();
    const response = await app.inject({ method: 'GET', url: '/payments/prices' });
    expect(response.json()).toEqual({ ok: true, data: { monthly: 60, vip: 250 } });
  });

  it('creates an invoice for a user who can use it', async () => {
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/payments/create-invoice',
      payload: { plan: 'vip' },
    });
    expect(response.json()).toEqual({ ok: true, data: { link: 'https://t.me/$link' } });
  });

  it('does not sell Pro to a user whose access is already unlimited', async () => {
    hasUnlimitedAccess.mockResolvedValueOnce(true);
    const app = await createApp();
    const response = await app.inject({
      method: 'POST',
      url: '/payments/create-invoice',
      payload: {},
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ ok: false, error: expect.stringContaining('уже') });
    expect(callApi).not.toHaveBeenCalled();
  });
});
