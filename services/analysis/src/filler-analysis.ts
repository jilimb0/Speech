import type {
  AudioSegment,
  FillerAnalysisInput,
  FillerAnalysisResult,
  FillerCount,
  Language,
  PauseMetrics,
  RepeatedWord,
  SpeechRate,
} from '@speech/shared';
import { getFillers } from './filler-dictionary.js';
import { analyzeProfanityTokens } from './profanity-dictionary.js';

const SLOW_WPM_THRESHOLD = 100;
const FAST_WPM_THRESHOLD = 160;

// Слова короче этой длины игнорируются при подсчёте повторов
const MIN_REPEATED_WORD_LENGTH = 4;
// Минимальное количество повторений, чтобы слово попало в repeated
const MIN_REPEAT_COUNT = 3;
// Топ N fillers в отчёте
const TOP_FILLERS_LIMIT = 5;
// Топ N повторяющихся слов
const TOP_REPEATED_LIMIT = 5;

/**
 * Нормализует текст: нижний регистр, убирает пунктуацию.
 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:«»"'()\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Токенизирует нормализованный текст в массив слов.
 */
function tokenize(text: string): string[] {
  return text.split(' ').filter((w) => w.length > 0);
}

/**
 * Определяет темп речи по словам в минуту.
 */
function classifySpeechRate(wpm: number): SpeechRate {
  if (wpm < SLOW_WPM_THRESHOLD) return 'slow';
  if (wpm > FAST_WPM_THRESHOLD) return 'fast';
  return 'moderate';
}

/**
 * Граница слова для кириллицы: пробел или начало/конец строки.
 * \b не работает с Unicode в JS, поэтому используем lookahead/lookbehind.
 */
function buildCyrillicPattern(filler: string): RegExp {
  const escaped = escapeRegex(filler);
  // Граница: начало строки или пробел слева, конец строки или пробел справа
  return new RegExp(`(?:^|(?<= ))${escaped}(?=$| )`, 'g');
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Считает вхождения fillers в тексте.
 * Многословные fillers матчатся первыми, чтобы избежать двойного подсчёта.
 */
function countFillers(
  normalizedText: string,
  customFillers: string[] = [],
  language: Language = 'ru',
): Map<string, number> {
  const dict = getFillers(language);
  const fillers = [...customFillers, ...dict];
  const counts = new Map<string, number>();

  let workingText = normalizedText;

  for (const filler of fillers) {
    const pattern = buildCyrillicPattern(filler);
    const matches = workingText.match(pattern);
    if (matches && matches.length > 0) {
      counts.set(filler, (counts.get(filler) ?? 0) + matches.length);
      // Заменяем найденные вхождения пробелами, чтобы не считать дважды
      workingText = workingText.replace(pattern, ' '.repeat(filler.length));
    }
  }

  return counts;
}

/**
 * Находит повторяющиеся слова, которые не входят в словарь fillers.
 */
function findRepeatedWords(tokens: string[], fillerSet: Set<string>): RepeatedWord[] {
  const wordCounts = new Map<string, number>();

  for (const token of tokens) {
    if (token.length < MIN_REPEATED_WORD_LENGTH) continue;
    if (fillerSet.has(token)) continue;
    wordCounts.set(token, (wordCounts.get(token) ?? 0) + 1);
  }

  return Array.from(wordCounts.entries())
    .filter(([, count]) => count >= MIN_REPEAT_COUNT)
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_REPEATED_LIMIT)
    .map(([word, count]) => ({ word, count }));
}

/**
 * Порог (в секундах) для определения затяжной паузы («зависания»).
 */
export const HESITATION_PAUSE_THRESHOLD_SEC = 1.5;

/**
 * Вычисляет метрики пауз молчания между сегментами речи.
 */
export function calculatePauseMetrics(
  segments?: AudioSegment[],
  thresholdSec = HESITATION_PAUSE_THRESHOLD_SEC,
): PauseMetrics {
  if (!segments || segments.length <= 1) {
    return {
      pauseCount: 0,
      totalPauseDurationSec: 0,
      longestPauseSec: 0,
    };
  }

  let pauseCount = 0;
  let totalPauseDurationSec = 0;
  let longestPauseSec = 0;

  for (let i = 0; i < segments.length - 1; i++) {
    const current = segments[i];
    const next = segments[i + 1];
    if (!current || !next) continue;

    const gap = next.start - current.end;
    if (gap >= thresholdSec) {
      pauseCount++;
      const roundedGap = Math.round(gap * 10) / 10;
      totalPauseDurationSec += roundedGap;
      if (roundedGap > longestPauseSec) {
        longestPauseSec = roundedGap;
      }
    }
  }

  return {
    pauseCount,
    totalPauseDurationSec: Math.round(totalPauseDurationSec * 10) / 10,
    longestPauseSec,
  };
}

/**
 * Основная функция анализа fillers.
 */
export function analyzeFillers(input: FillerAnalysisInput): FillerAnalysisResult {
  const {
    normalizedTranscript,
    audioDurationSec,
    customFillers = [],
    language = 'ru',
    segments,
    mode = 'fillers',
  } = input;

  const normalized = normalizeText(normalizedTranscript);
  const tokens = tokenize(normalized);
  const totalWords = tokens.length;

  const durationMinutes = audioDurationSec / 60;
  const wordsPerMinute = durationMinutes > 0 ? Math.round(totalWords / durationMinutes) : 0;
  const speechRate = classifySpeechRate(wordsPerMinute);

  const shouldAnalyzeFillers = mode === 'fillers' || mode === 'combined';
  const fillerCounts = shouldAnalyzeFillers
    ? countFillers(normalized, customFillers, language)
    : new Map<string, number>();

  let totalFillers = 0;
  const topFillers: FillerCount[] = [];

  for (const [filler, count] of fillerCounts.entries()) {
    totalFillers += count;
    topFillers.push({ filler, count });
  }

  topFillers.sort((a, b) => b.count - a.count);
  const limitedTopFillers = topFillers.slice(0, TOP_FILLERS_LIMIT);

  const fillersPerMinute =
    durationMinutes > 0 ? Math.round((totalFillers / durationMinutes) * 10) / 10 : 0;

  // Для repeated words используем все filler-слова как стоп-список
  const dict = getFillers(language);
  const fillerTokenSet = new Set<string>([...dict, ...customFillers].flatMap((f) => f.split(' ')));
  const repeatedWords = findRepeatedWords(tokens, fillerTokenSet);
  const pauseMetrics = calculatePauseMetrics(segments);

  const baseResult: FillerAnalysisResult = {
    totalWords,
    totalFillers,
    fillersPerMinute,
    wordsPerMinute,
    speechRate,
    topFillers: limitedTopFillers,
    repeatedWords,
    pauseMetrics,
  };

  if (mode === 'clean-speech' || mode === 'combined') {
    const { profanityCount, topProfanity } = analyzeProfanityTokens(tokens, language);
    const profanityPerMinute =
      durationMinutes > 0 ? Math.round((profanityCount / durationMinutes) * 10) / 10 : 0;
    return {
      ...baseResult,
      mode,
      profanityCount,
      profanityPerMinute,
      topProfanity,
      isCleanSpeech: profanityCount === 0,
    };
  }

  return baseResult;
}
