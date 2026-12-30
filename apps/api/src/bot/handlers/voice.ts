import { analyzeFillers, calculateScore, generateAiCoach } from '@speech/analysis';
import {
  countTodaySessions,
  createSession,
  getUserByTelegramId,
  upsertUser,
} from '@speech/sessions';
import type { AiCoachResult, FillerAnalysisResult, ScoringResult } from '@speech/shared';
import {
  FasterWhisperProvider,
  InMemoryTranscriptionCache,
  ManagedWhisperProvider,
  SpeechService,
  withTempAudioFile,
} from '@speech/speech';
import type { BotClient, Message } from '@tgwrapper/core';
import { config } from '../../config.js';
import { log } from '../../log.js';
import { PREMIUM_PLANS } from '../../premium-plans.js';
import { getApiClient, TELEGRAM_FILE_BASE } from '../telegram-api.js';

export interface VoiceMessage {
  file_id: string;
  duration: number;
  mime_type?: string;
  file_size?: number;
}

interface GetFileResult {
  file_path?: string;
}

interface SendMessageResult {
  message_id: number;
}

/**
 * The Raspberry Pi needs about 1.8 s for each second of speech, and a recording can last 90 s.
 * Keep it below the bridge's own limit (`services/http-bridge/Dockerfile`) and the 300 s after
 * which Node's fetch gives up on a server that has not answered (ADR-0001).
 */
const VOICE_TRANSCRIBE_TIMEOUT_MS = 240_000;

const speechProvider =
  config.speechProvider === 'managed'
    ? new ManagedWhisperProvider()
    : new FasterWhisperProvider({ timeoutMs: VOICE_TRANSCRIBE_TIMEOUT_MS });

const transcriptionCache = new InMemoryTranscriptionCache();
const speechService = new SpeechService(speechProvider, {
  cache: transcriptionCache,
  timeoutMs: VOICE_TRANSCRIBE_TIMEOUT_MS,
});

const RATE_LABELS: Record<string, string> = {
  slow: 'медленный 🐢',
  moderate: 'умеренный ✅',
  fast: 'быстрый ⚡',
};

function scoreEmoji(score: number): string {
  if (score >= 85) return '🟢';
  if (score >= 70) return '🟡';
  if (score >= 50) return '🟠';
  return '🔴';
}

function buildReport(
  durationSec: number,
  analysis: FillerAnalysisResult,
  scoring: ScoringResult,
  aiCoach?: AiCoachResult | null,
): string {
  const rateLabel = RATE_LABELS[analysis.speechRate] ?? 'умеренный';
  const topFillersText =
    analysis.topFillers.length > 0
      ? analysis.topFillers
          .slice(0, 3)
          .map((f) => `«${f.filler}» — ${f.count}`)
          .join(', ')
      : 'не найдено';

  let pausesText = '';
  if (analysis.pauseMetrics && analysis.pauseMetrics.pauseCount > 0) {
    pausesText = `\n⏸ Паузы зависания: ${analysis.pauseMetrics.pauseCount} (до ${analysis.pauseMetrics.longestPauseSec} сек)`;
  }

  let exerciseText = '';
  const firstExercise = aiCoach?.exercises[0];
  if (firstExercise) {
    exerciseText = `\n\n🎯 *Упражнение от коуча:*\n*${firstExercise.title}*\n${firstExercise.description}${firstExercise.practiceText ? `\n_Тренировка: ${firstExercise.practiceText}_` : ''}`;
  }

  let cleanSpeechText = '';
  if (analysis.profanityCount && analysis.profanityCount > 0) {
    const masked = analysis.topProfanity?.map((p) => `«${p.filler}» (${p.count})`).join(', ') ?? '';
    cleanSpeechText = `\n🧼 Clean Speech: ${analysis.profanityCount}${masked ? ` (${masked})` : ''}`;
  }

  return `*Результат анализа*\n\n⏱ Длительность: ${durationSec} сек\n🔤 Слов-паразитов: ${analysis.totalFillers}\n📌 Чаще всего: ${topFillersText}\n🎙 Темп: ${rateLabel}${pausesText}${cleanSpeechText}\n${scoreEmoji(scoring.sessionScore)} Оценка: ${scoring.sessionScore}/100\n\n💡 ${scoring.advice}${exerciseText}`;
}

const MAX_AUDIO_FILE_SIZE = 20 * 1024 * 1024; // 20MB limit
const ALLOWED_MIME_PREFIXES = ['audio/', 'video/mp4', 'video/ogg'];

function isValidAudioBuffer(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  const b0 = buf[0];
  const b1 = buf[1];
  const b2 = buf[2];
  const b3 = buf[3];
  const b4 = buf[4];
  const b5 = buf[5];
  const b6 = buf[6];
  const b7 = buf[7];

  // OGG: starts with OggS
  if (b0 === 0x4f && b1 === 0x67 && b2 === 0x67 && b3 === 0x53) return true;
  // WAV: starts with RIFF
  if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) return true;
  // MP3: ID3 header or sync frame 0xFF 0xE0+
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) return true;
  if (b0 === 0xff && b1 !== undefined && (b1 & 0xe0) === 0xe0) return true;
  // MP4 / M4A: ftyp at offset 4
  if (b4 === 0x66 && b5 === 0x74 && b6 === 0x79 && b7 === 0x70) return true;
  // FLAC: fLaC
  if (b0 === 0x66 && b1 === 0x4c && b2 === 0x61 && b3 === 0x43) return true;
  return false;
}

async function downloadVoice(fileId: string): Promise<Buffer> {
  const api = getApiClient();
  // ApiClient returns the content of Telegram's `result`, not the whole answer.
  const { file_path: filePath } = await api.callApiUnsafe<GetFileResult>('getFile', {
    file_id: fileId,
  });
  if (!filePath) throw new Error('No file_path from Telegram API');

  const fileUrl = `${TELEGRAM_FILE_BASE}/${filePath}`;
  const res = await fetch(fileUrl, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Failed to download file: ${res.status}`);

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_AUDIO_FILE_SIZE) {
    throw new Error('Downloaded audio exceeds maximum permitted size of 20MB');
  }

  if (!isValidAudioBuffer(buffer)) {
    throw new Error('Downloaded file does not match any recognized audio format headers');
  }

  return buffer;
}

async function deleteStatusMessage(chatId: number, messageId: number): Promise<void> {
  await getApiClient()
    .callApiUnsafe('deleteMessage', { chat_id: chatId, message_id: messageId })
    .catch(() => {});
}

const processingChats = new Set<number>();

async function resolveUser(telegramUserId: number | undefined, msg: Message) {
  if (!telegramUserId) return null;
  let user = await getUserByTelegramId(telegramUserId);
  if (!user) {
    user = await upsertUser({
      telegramUserId,
      username: (msg.from as { username?: string })?.username ?? null,
      firstName: (msg.from as { first_name?: string })?.first_name ?? null,
    }).catch(() => null);
  }
  return user;
}

async function processAndSendResults(
  bot: BotClient,
  chatId: number,
  durationSec: number,
  voice: VoiceMessage,
  user: Awaited<ReturnType<typeof resolveUser>>,
  statusMessageId: number,
) {
  const audio = await downloadVoice(voice.file_id);
  const transcription = await withTempAudioFile('voice', audio, 'ogg', (path) =>
    speechService.transcribe(path),
  );

  if (transcription.status === 'failed' || transcription.rawTranscript.length < 5) {
    await deleteStatusMessage(chatId, statusMessageId);
    await bot.sendMessage(
      chatId,
      'Не удалось нормально разобрать запись. Попробуй в более тихом месте.',
    );
    return;
  }

  const analysis = analyzeFillers({
    normalizedTranscript: transcription.normalizedTranscript,
    audioDurationSec: durationSec,
    segments: transcription.segments,
    mode: 'combined',
  });

  const scoring = calculateScore({
    audioDurationSec: durationSec,
    totalFillers: analysis.totalFillers,
    fillersPerMinute: analysis.fillersPerMinute,
    wordsPerMinute: analysis.wordsPerMinute,
    speechRate: analysis.speechRate,
    topFillers: analysis.topFillers,
    repeatedWords: analysis.repeatedWords,
    pauseMetrics: analysis.pauseMetrics,
    mode: analysis.mode,
    profanityCount: analysis.profanityCount,
    profanityPerMinute: analysis.profanityPerMinute,
  });

  const aiCoach = await generateAiCoach(
    {
      topFillers: analysis.topFillers,
      wordsPerMinute: analysis.wordsPerMinute,
      speechRate: analysis.speechRate,
      pauseMetrics: analysis.pauseMetrics,
      transcriptSnippet: transcription.rawTranscript,
    },
    {
      baseUrl: config.aiBaseUrl,
      apiKey: config.aiApiKey,
      model: config.aiModel,
    },
  );

  const session = user
    ? await createSession({
        userId: user.id,
        audioDurationSec: durationSec,
        rawTranscript: transcription.rawTranscript,
        normalizedTranscript: transcription.normalizedTranscript,
        transcriptionStatus: transcription.status,
        totalWords: analysis.totalWords,
        totalFillers: analysis.totalFillers,
        fillersPerMinute: analysis.fillersPerMinute,
        wordsPerMinute: analysis.wordsPerMinute,
        speechRate: analysis.speechRate,
        topFillers: analysis.topFillers,
        repeatedWords: analysis.repeatedWords,
        sessionScore: scoring.sessionScore,
        summaryText: scoring.summaryText,
        advice: scoring.advice,
        pauseMetrics: analysis.pauseMetrics,
        exercises: aiCoach.exercises,
      })
    : null;

  await deleteStatusMessage(chatId, statusMessageId);

  await bot.sendMessage(chatId, buildReport(durationSec, analysis, scoring, aiCoach), {
    parse_mode: 'Markdown',
    reply_markup: session
      ? {
          inline_keyboard: [
            [
              {
                text: '📊 Открыть в Mini App',
                web_app: { url: `${config.webAppUrl}#/session/${session.id}` },
              },
            ],
          ],
        }
      : undefined,
  });
}

export async function handleVoiceMessage(
  bot: BotClient,
  msg: Message,
  voice: VoiceMessage,
): Promise<void> {
  const chatId = msg.chat.id;
  if (processingChats.has(chatId)) {
    await bot.sendMessage(chatId, 'Предыдущее сообщение ещё обрабатывается. Подожди немного.');
    return;
  }

  processingChats.add(chatId);
  try {
    await checkAndAnalyzeVoice(bot, msg, voice);
  } finally {
    processingChats.delete(chatId);
  }
}

async function checkAndAnalyzeVoice(
  bot: BotClient,
  msg: Message,
  voice: VoiceMessage,
): Promise<void> {
  const chatId = msg.chat.id;
  const durationSec = voice.duration;
  const api = getApiClient();

  const fromUser = msg.from as { id?: number } | undefined;
  const telegramUserId = fromUser?.id;

  if (durationSec < config.minAudioDurationSec) {
    await bot.sendMessage(
      chatId,
      `Слишком коротко. Запиши хотя бы ${config.minAudioDurationSec}–30 секунд живой речи.`,
    );
    return;
  }

  if (durationSec > config.maxAudioDurationSec) {
    await bot.sendMessage(
      chatId,
      `Запись слишком длинная. Оптимально — 30–60 секунд, максимум ${config.maxAudioDurationSec} секунд.`,
    );
    return;
  }

  if (voice.file_size && voice.file_size > MAX_AUDIO_FILE_SIZE) {
    await bot.sendMessage(chatId, 'Аудиофайл слишком большой. Максимальный размер — 20 МБ.');
    return;
  }

  if (
    voice.mime_type &&
    !ALLOWED_MIME_PREFIXES.some((prefix) => voice.mime_type?.startsWith(prefix))
  ) {
    await bot.sendMessage(
      chatId,
      'Неподдерживаемый формат файла. Отправь голосовое сообщение или аудиозапись.',
    );
    return;
  }

  const user = await resolveUser(telegramUserId, msg);

  if (
    user &&
    user.plan === 'free' &&
    (await countTodaySessions(user.id)) >= config.freeDailySessionLimit
  ) {
    await bot.sendMessage(
      chatId,
      `На бесплатном тарифе доступно ${config.freeDailySessionLimit} анализа в день. Оформи Pro подписку командой /pro (всего ${PREMIUM_PLANS.monthly.amount} Stars) для безлимита или возвращайся завтра!`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `⭐ Оформить Pro (${PREMIUM_PLANS.monthly.amount} Stars)`,
                callback_data: 'buy_pro',
              },
            ],
            [{ text: '📊 Открыть историю', web_app: { url: config.webAppUrl } }],
          ],
        },
      },
    );
    return;
  }

  const { message_id: statusMessageId } = await api.callApiUnsafe<SendMessageResult>(
    'sendMessage',
    {
      chat_id: chatId,
      text: 'Слушаю запись и ищу слова-паразиты, повторы и общий темп речи. Это может занять пару минут…',
    },
  );

  try {
    await processAndSendResults(bot, chatId, durationSec, voice, user, statusMessageId);
  } catch (error) {
    await deleteStatusMessage(chatId, statusMessageId);
    await bot.sendMessage(chatId, 'Ошибка при обработке записи. Попробуй ещё раз чуть позже.');
    log.error({ err: error }, 'Voice processing failed');
  }
}
