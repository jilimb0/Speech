import { readdir, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isAbandonedTempAudio } from '@speech/speech';

type RetentionLog = {
  debug: (details: object, message: string) => void;
  warn: (details: object, message: string) => void;
};

const RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Removes leftover temporary voice files (ADR-0001: raw audio is never kept).
 * Analysed sessions stay: history and the 7-day statistics are built from them.
 */
export async function runDataRetentionCleanup(
  log: RetentionLog,
  dir: string = tmpdir(),
): Promise<void> {
  try {
    const now = Date.now();
    for (const file of await readdir(dir)) {
      if (!isAbandonedTempAudio(file)) continue;
      const fullPath = join(dir, file);
      try {
        const s = await stat(fullPath);
        if (now - s.mtimeMs > RETENTION_MS) {
          await unlink(fullPath);
        }
      } catch (err) {
        log.debug({ err, file }, '[Retention] Failed to inspect or remove temp audio file');
      }
    }
  } catch (err) {
    log.warn({ err }, '[Retention] Temp audio directory cleanup failed');
  }
}
