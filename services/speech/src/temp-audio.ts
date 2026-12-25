import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

/** The only list of temporary audio names: files are written and cleaned up by it. */
const TEMP_AUDIO_PREFIXES = {
  voice: 'speech_',
  b2b: 'b2b-speech-',
  buffer: 'speech-',
} as const;

export type TempAudioKind = keyof typeof TEMP_AUDIO_PREFIXES;

export const TEMP_AUDIO_KINDS = Object.keys(TEMP_AUDIO_PREFIXES) as TempAudioKind[];

const filesInUse = new Set<string>();

/** True for a temporary audio file that no running transcription in this process needs. */
export function isAbandonedTempAudio(fileName: string): boolean {
  return (
    Object.values(TEMP_AUDIO_PREFIXES).some((prefix) => fileName.startsWith(prefix)) &&
    !filesInUse.has(fileName)
  );
}

/** Writes the audio to a temporary file for `use` and removes it afterwards, also on errors. */
export async function withTempAudioFile<T>(
  kind: TempAudioKind,
  audio: Buffer,
  fileExt: string,
  use: (path: string) => Promise<T>,
  dir: string = tmpdir(),
): Promise<T> {
  const path = join(dir, `${TEMP_AUDIO_PREFIXES[kind]}${randomUUID()}.${fileExt}`);
  filesInUse.add(basename(path));
  try {
    await writeFile(path, audio, { mode: 0o600 });
    return await use(path);
  } finally {
    // If this fails, the hourly cleanup removes the file later.
    await rm(path, { force: true }).catch((err: unknown) => {
      console.error('[temp-audio] Failed to remove a temporary file', err);
    });
    filesInUse.delete(basename(path));
  }
}
