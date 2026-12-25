import { hasUnlimitedAccess } from '@speech/sessions';
import type { FastifyInstance } from 'fastify'; /* [UDPA-GUARD: sec-webhook-idempotency] */
import { getApiClient } from '../bot/telegram-api.js';
import {
  ALREADY_UNLIMITED_TEXT,
  buildInvoicePayload,
  PREMIUM_CURRENCY,
  PREMIUM_PLANS,
  type PremiumPlanId,
} from '../premium-plans.js';

export async function paymentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/payments/prices', async () => ({
    ok: true,
    data: { monthly: PREMIUM_PLANS.monthly.amount, vip: PREMIUM_PLANS.vip.amount },
  }));

  app.post('/payments/create-invoice', async (request, reply) => {
    if (await hasUnlimitedAccess(request.telegramUserId)) {
      return reply.code(409).send({ ok: false, error: ALREADY_UNLIMITED_TEXT });
    }

    const body = (request.body as { plan?: string } | undefined) ?? {};
    const planId: PremiumPlanId = body.plan === 'vip' ? 'vip' : 'monthly';
    const { title, amount } = PREMIUM_PLANS[planId];
    const description =
      planId === 'vip'
        ? 'Годовой безлимитный доступ к нейросетевому анализу речи и приоритетной очереди Whisper'
        : 'Безлимитный доступ ко всем функциям анализа речи, включая неограниченные сессии и расширенную статистику.';

    const api = getApiClient();
    const invoice = await api.callApiUnsafe<{ result: string }>('createInvoiceLink', {
      title,
      description,
      payload: buildInvoicePayload(request.telegramUserId, planId),
      currency: PREMIUM_CURRENCY,
      prices: [{ label: title, amount }],
      provider_token: '',
    });

    return { ok: true, data: { link: invoice.result } };
  });
}
