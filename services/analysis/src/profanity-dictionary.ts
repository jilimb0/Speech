import type { FillerCount, Language } from '@speech/shared';

/**
 * Redacts a detected profanity token for safe UI/log display (e.g. "fuck" -> "f***").
 */
export function maskWord(word: string): string {
  const trimmed = word.trim();
  if (trimmed.length <= 1) return '*';
  return `${trimmed[0]}${'*'.repeat(trimmed.length - 1)}`;
}

// Stem/word patterns anchored at token boundaries to avoid false positives
// on benign words (e.g. "скрепка", "херсонский", "употреблять", "class", "document").
const SLAVIC_PROFANITY_PATTERNS: readonly RegExp[] = [
  /^бл[яя]д?[ьиейюят]?[а-яіїєґ]*$/u,
  /^бл[яя]$/u,
  /^пизд[а-яіїєґ]*$/u,
  /^пізд[а-яіїєґ]*$/u,
  /^ху[йяюеёіїє][а-яіїєґ]*$/u,
  /^наху[йя]$/u,
  /^поху[йя]$/u,
  /^(?:о|а|под|за|на|про|у|в|до|пере)?[еёє]б[ауоиыеіїєґ][а-яіїєґ]*$/u,
  /^сук[аиеуой]+$/u,
  /^суч[кауио][а-яіїєґ]*$/u,
  /^муд[аио][кч][а-яіїєґ]*$/u,
  /^дерьм[аоуе]+$/u,
  /^гівн[аоуі]+$/u,
  /^говн[аоуе]+$/u,
  /^хер(?:ня|ово|овий|овый)?$/u,
  /^залуп[а-яіїєґ]*$/u,
  /^курв[аиеуо]+$/u,
];

const EN_PROFANITY_PATTERNS: readonly RegExp[] = [
  /^f+u+c+k+(?:ing|ed|er|ers|s)?$/i,
  /^s+h+i+t+(?:ty|ting|ted|s)?$/i,
  /^b+u+l+l+s+h+i+t+$/i,
  /^b+i+t+c+h+(?:es|ing|ed|y)?$/i,
  /^a+s+s+h+o+l+e+s?$/i,
  /^d+a+m+n+(?:ed|it)?$/i,
  /^c+r+a+p+(?:py)?$/i,
  /^w+t+f+$/i,
];

const FALSE_POSITIVE_ALLOWLIST = new Set([
  'херсон',
  'херсонский',
  'херсонський',
  'употреблять',
  'скрепка',
  'скрепку',
  'колебаться',
  'хлеб',
  'небо',
  'ребенок',
  'себе',
  'тебе',
  'лебедь',
  'class',
  'classic',
  'document',
  'assume',
  'assess',
  'assistant',
]);

function getPatternsForLanguage(language: Language): readonly RegExp[] {
  if (language === 'en') return EN_PROFANITY_PATTERNS;
  return [...SLAVIC_PROFANITY_PATTERNS, ...EN_PROFANITY_PATTERNS];
}

export function isProfaneToken(token: string, language: Language = 'ru'): boolean {
  const normalized = token.toLowerCase().trim();
  if (!normalized || FALSE_POSITIVE_ALLOWLIST.has(normalized)) return false;
  const patterns = getPatternsForLanguage(language);
  return patterns.some((pattern) => pattern.test(normalized));
}

export interface ProfanityAnalysis {
  profanityCount: number;
  topProfanity: FillerCount[];
}

export function analyzeProfanityTokens(
  tokens: readonly string[],
  language: Language = 'ru',
): ProfanityAnalysis {
  const maskedCounts = new Map<string, number>();
  let profanityCount = 0;

  for (const token of tokens) {
    if (isProfaneToken(token, language)) {
      profanityCount++;
      const masked = maskWord(token);
      maskedCounts.set(masked, (maskedCounts.get(masked) ?? 0) + 1);
    }
  }

  const topProfanity = Array.from(maskedCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([filler, count]) => ({ filler, count }));

  return { profanityCount, topProfanity };
}
