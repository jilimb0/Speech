import { access, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { TEMP_AUDIO_KINDS, withTempAudioFile } from '@speech/speech';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sessionsAccess = vi.hoisted(() => vi.fn());

// Any use of the sessions package by the job is recorded, whatever the function is called.
vi.mock('@speech/sessions', () => ({
  cleanupExpiredSessions: sessionsAccess,
  getDb: sessionsAccess,
}));

import { runDataRetentionCleanup } from './retention.js';

const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn() };
const TWO_DAYS_AGO = new Date(Date.now() - 48 * 60 * 60 * 1000);

describe('hourly retention job', () => {
  let dir: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    dir = await mkdtemp(join(tmpdir(), 'retention-test-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true });
  });

  it('never removes analysed sessions', async () => {
    await runDataRetentionCleanup(log, dir);

    expect(sessionsAccess).not.toHaveBeenCalled();
  });

  it('removes only temporary audio older than 24 hours', async () => {
    const names = [
      'speech_1700000000_old.ogg',
      'speech-1700000000-old.ogg',
      'b2b-speech-old.wav',
      'other-old.txt',
      'speech_1700000000_new.ogg',
    ];
    for (const name of names) {
      await writeFile(join(dir, name), 'x');
      if (name.includes('old')) await utimes(join(dir, name), TWO_DAYS_AGO, TWO_DAYS_AGO);
    }

    await runDataRetentionCleanup(log, dir);

    expect((await readdir(dir)).sort()).toEqual(['other-old.txt', 'speech_1700000000_new.ogg']);
  });

  it('recognises every file the app writes, but leaves it alone while it is in use', async () => {
    for (const kind of TEMP_AUDIO_KINDS) {
      const path = await withTempAudioFile(
        kind,
        Buffer.from('x'),
        'ogg',
        async (inUse) => {
          await utimes(inUse, TWO_DAYS_AGO, TWO_DAYS_AGO);
          await runDataRetentionCleanup(log, dirname(inUse));
          await access(inUse);
          return inUse;
        },
        dir,
      );
      expect(await readdir(dir)).toEqual([]);

      // The same file left behind by a process that was killed.
      await writeFile(path, 'x');
      await utimes(path, TWO_DAYS_AGO, TWO_DAYS_AGO);
      await runDataRetentionCleanup(log, dir);
      expect(await readdir(dir)).toEqual([]);
    }
  });

  it('leaves no file behind when transcription fails', async () => {
    const failing = withTempAudioFile(
      'voice',
      Buffer.from('x'),
      'ogg',
      async () => {
        throw new Error('whisper down');
      },
      dir,
    );
    await expect(failing).rejects.toThrow('whisper down');
    expect(await readdir(dir)).toEqual([]);
  });
});
