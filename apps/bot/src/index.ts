/**
 * Bot entry point для dev-режима (polling).
 * В production бот работает через webhook в apps/api.
 */
import { requireEnv } from '@speech/shared';

export interface DevBotConfig {
  token: string;
  apiUrl: string;
}

export function loadDevBotConfig(): DevBotConfig {
  return {
    token: requireEnv('TELEGRAM_BOT_TOKEN'),
    apiUrl: requireEnv('API_URL'),
  };
}

export async function startDevBot(): Promise<void> {
  const { apiUrl } = loadDevBotConfig();
  const healthUrl = `${apiUrl.replace(/\/$/, '')}/health`;
  const response = await fetch(healthUrl, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) {
    throw new Error(`Speech API healthcheck failed (${response.status}) at ${healthUrl}`);
  }
  console.info(`[speech/bot] Dev bot verified API at ${healthUrl}; polling runs inside apps/api.`);
}

const isMain = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isMain) {
  startDevBot().catch((err) => {
    console.error('[speech/bot] Startup failed:', err);
    process.exitCode = 1;
  });
}
