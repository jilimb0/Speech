import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerTmaAuth } from './tma-auth.js';

describe('TMA Auth Middleware', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('allows public health check endpoints without initData', async () => {
    process.env.NODE_ENV = 'production';
    const app = Fastify();
    await registerTmaAuth(app);
    app.get('/health', async () => ({ ok: true }));

    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it('blocks dev bypass when in production environment', async () => {
    process.env.NODE_ENV = 'production';
    process.env.TELEGRAM_BOT_TOKEN = 'test:token';
    const app = Fastify();
    await registerTmaAuth(app);
    app.get('/protected', async (req) => ({ user: req.telegramUserId }));

    const res = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { 'x-telegram-init-data': 'dev' },
    });

    expect(res.statusCode).toBe(401);
  });

  const devLoginStatus = async (env: Record<string, string | undefined>): Promise<number> => {
    for (const name of ['NODE_ENV', 'DEV_MODE', 'ALLOW_DEV_AUTH_BYPASS']) delete process.env[name];
    Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'test:token', ...env });
    const app = Fastify();
    await registerTmaAuth(app);
    app.get('/protected', async (req) => ({ user: req.telegramUserId }));
    const headers = { 'x-telegram-init-data': 'dev' };
    return (await app.inject({ method: 'GET', url: '/protected', headers })).statusCode;
  };

  it('refuses the dev login unless DEV_MODE=true is set explicitly', async () => {
    expect(await devLoginStatus({ NODE_ENV: 'development' })).toBe(401);
    expect(await devLoginStatus({ NODE_ENV: 'development', ALLOW_DEV_AUTH_BYPASS: 'true' })).toBe(
      401,
    );
    expect(await devLoginStatus({})).toBe(401);
    expect(await devLoginStatus({ NODE_ENV: 'test' })).toBe(401);
    expect(await devLoginStatus({ DEV_MODE: 'true' })).toBe(200);
  });

  it('refuses the dev login in production even with DEV_MODE=true', async () => {
    expect(
      await devLoginStatus({
        NODE_ENV: 'production',
        DEV_MODE: 'true',
        ALLOW_DEV_AUTH_BYPASS: 'true',
      }),
    ).toBe(401);
  });

  it('allows dev bypass in development when DEV_MODE is on and initData is dev', async () => {
    process.env.NODE_ENV = 'development';
    process.env.DEV_MODE = 'true';
    const app = Fastify();
    await registerTmaAuth(app);
    app.get('/protected', async (req) => ({ user: req.telegramUserId }));

    const res = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { 'x-telegram-init-data': 'dev' },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ user: 387147568 });
  });
});
