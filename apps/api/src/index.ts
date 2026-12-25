import crypto from 'node:crypto';
import cors from '@fastify/cors';
import * as Sentry from '@sentry/node';
import Fastify from 'fastify';
import { createBot } from './bot/index.js';
import { config } from './config.js';
import { registerTmaAuth } from './middleware/tma-auth.js';
import { runDataRetentionCleanup } from './retention.js';
import { b2bTranscribeRoutes } from './routes/b2b-transcribe.js';
import { paymentRoutes } from './routes/payments.js';
import { sessionRoutes } from './routes/sessions.js';

const sentryDsn = process.env.SENTRY_DSN;
if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    environment: process.env.NODE_ENV ?? 'development',
    tracesSampleRate: 0.1,
  });
}

const logger = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
});

process.on('unhandledRejection', (reason) => {
  Sentry.captureException(reason);
});

await logger.register(cors, {
  origin: process.env.CORS_ORIGIN ?? false,
});

// Observability and defensive security headers
logger.addHook('onRequest', async (request, reply) => {
  const rawCorrelationId = request.headers['x-correlation-id'] || request.headers['x-request-id'];
  const correlationId = Array.isArray(rawCorrelationId)
    ? rawCorrelationId[0]
    : rawCorrelationId || crypto.randomUUID();
  void reply.header('X-Correlation-ID', correlationId);
  void reply.header('X-Content-Type-Options', 'nosniff');
  void reply.header('X-Frame-Options', 'DENY');
  void reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});

// Private Network Access: allow public→Tailscale requests
logger.addHook('onSend', async (_request, reply) => {
  void reply.header('Access-Control-Allow-Private-Network', 'true');
});

await registerTmaAuth(logger);
await logger.register(b2bTranscribeRoutes);
await logger.register(sessionRoutes);
await logger.register(paymentRoutes);

logger.get('/health', async () => ({ ok: true, status: 'ok', ts: new Date().toISOString() }));
logger.get('/healthz', async () => ({ ok: true, status: 'ok', ts: new Date().toISOString() }));
logger.get('/api/health', async () => ({ ok: true, status: 'ok', ts: new Date().toISOString() }));
logger.get('/api/healthz', async () => ({ ok: true, status: 'ok', ts: new Date().toISOString() }));

// Start Telegram bot (polling)
await createBot();
logger.log.info('Telegram bot started (polling)');

// Hourly removal of temporary audio files older than 24h
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const retentionTimer = setInterval(() => {
  void runDataRetentionCleanup(logger.log);
}, CLEANUP_INTERVAL_MS);
retentionTimer.unref();
void runDataRetentionCleanup(logger.log);

// Start HTTP server (for Mini App API)
try {
  await logger.listen({ port: config.port, host: config.host });
  logger.log.info(`API listening on ${config.host}:${config.port}`);
} catch (err) {
  logger.log.error(err);
  process.exit(1);
}
