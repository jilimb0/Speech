import { describe, expect, it } from 'vitest';
import { analyzeFillers, calculateScore, maskWord } from '../index.js';

describe('maskWord', () => {
  it('masks profanity words preserving only the first character', () => {
    expect(maskWord('блин')).toBe('б***');
    expect(maskWord('fuck')).toBe('f***');
    expect(maskWord('a')).toBe('*');
  });
});

describe('Clean Speech mode', () => {
  it('keeps default fillers mode backward-compatible without profanity metrics', () => {
    const result = analyzeFillers({
      normalizedTranscript: 'ну короче привет',
      audioDurationSec: 30,
      language: 'ru',
    });

    expect(result.totalFillers).toBe(2);
    expect(result.profanityCount).toBeUndefined();
    expect(result.isCleanSpeech).toBeUndefined();
  });

  it('detects Russian and Ukrainian profanity in clean-speech mode and masks output', () => {
    const result = analyzeFillers({
      normalizedTranscript: 'блядь это сука просто пиздец какой-то бля',
      audioDurationSec: 60,
      language: 'ru',
      mode: 'clean-speech',
    });

    expect(result.mode).toBe('clean-speech');
    expect(result.profanityCount).toBe(4);
    expect(result.profanityPerMinute).toBe(4);
    expect(result.isCleanSpeech).toBe(false);
    expect(result.topProfanity?.length).toBeGreaterThan(0);
    expect(result.topProfanity?.every((item) => item.filler.includes('*'))).toBe(true);
  });

  it('detects English profanity in combined mode', () => {
    const result = analyzeFillers({
      normalizedTranscript: 'like what the fuck man that is total bullshit um',
      audioDurationSec: 30,
      language: 'en',
      mode: 'combined',
    });

    expect(result.mode).toBe('combined');
    expect(result.totalFillers).toBe(2); // like, um
    expect(result.profanityCount).toBe(2); // fuck, bullshit
    expect(result.isCleanSpeech).toBe(false);
  });

  it('avoids false positives on benign words containing similar substrings', () => {
    const result = analyzeFillers({
      normalizedTranscript:
        'употреблять скрепку команда корабль классика херсонский скипидарный документ',
      audioDurationSec: 60,
      language: 'ru',
      mode: 'clean-speech',
    });

    expect(result.profanityCount).toBe(0);
    expect(result.isCleanSpeech).toBe(true);
  });

  it('scores clean-speech strictly and praises clean speech when zero profanity is found', () => {
    const cleanScore = calculateScore({
      audioDurationSec: 60,
      totalFillers: 0,
      fillersPerMinute: 0,
      wordsPerMinute: 125,
      speechRate: 'moderate',
      topFillers: [],
      repeatedWords: [],
      mode: 'clean-speech',
      profanityCount: 0,
      profanityPerMinute: 0,
    });

    expect(cleanScore.sessionScore).toBe(100);
    expect(cleanScore.summaryText).toMatch(/чистая речь/i);

    const dirtyScore = calculateScore({
      audioDurationSec: 60,
      totalFillers: 0,
      fillersPerMinute: 0,
      wordsPerMinute: 125,
      speechRate: 'moderate',
      topFillers: [],
      repeatedWords: [],
      mode: 'clean-speech',
      profanityCount: 3,
      profanityPerMinute: 3,
    });

    expect(dirtyScore.sessionScore).toBeLessThan(70);
    expect(dirtyScore.advice).toMatch(/паузой|нейтральным/i);
  });
});
