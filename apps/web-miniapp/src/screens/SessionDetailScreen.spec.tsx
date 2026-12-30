import type { Session } from '@speech/shared';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../api/client.js';
import { SessionDetailScreen } from './SessionDetailScreen.js';

const mockSession: Session = {
  id: 'sess-1',
  userId: 'user-1',
  source: 'telegram',
  audioDurationSec: 45,
  rawTranscript: 'привет мир',
  normalizedTranscript: 'привет мир',
  transcriptionStatus: 'ok',
  totalWords: 12,
  totalFillers: 0,
  fillersPerMinute: 0,
  wordsPerMinute: 120,
  speechRate: 'moderate',
  topFillers: [],
  repeatedWords: [],
  sessionScore: 88,
  summaryText: 'Чистая речь',
  advice: 'Отличная работа',
  mode: 'clean-speech',
  profanityCount: 1,
  profanityPerMinute: 1.3,
  topProfanity: [{ filler: 'б***', count: 1 }],
  isCleanSpeech: false,
  createdAt: new Date('2026-12-30T10:00:00.000Z'),
};

describe('SessionDetailScreen', () => {
  it('renders Clean Speech badge and masked profanity summary when present', async () => {
    vi.spyOn(api, 'getSession').mockResolvedValueOnce(mockSession);

    render(
      <MemoryRouter initialEntries={['/sessions/sess-1']}>
        <Routes>
          <Route path="/sessions/:id" element={<SessionDetailScreen />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Clean Speech: 1 нарушений/i)).toBeTruthy();
      expect(screen.getByText(/«б\*\*\*»/)).toBeTruthy();
    });
  });
});
