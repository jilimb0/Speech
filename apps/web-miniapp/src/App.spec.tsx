import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';

vi.mock('./screens/HistoryScreen.js', () => ({ HistoryScreen: () => <p>history</p> }));
vi.mock('./screens/PremiumScreen.js', () => ({ PremiumScreen: () => <p>premium</p> }));
vi.mock('./screens/ProgressScreen.js', () => ({ ProgressScreen: () => <p>progress</p> }));
vi.mock('./screens/SessionDetailScreen.js', async () => {
  const { useParams } = await import('react-router-dom');
  return { SessionDetailScreen: () => <p>session {useParams().id}</p> };
});

describe('App routes', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it.each([
    ['', 'history'],
    ['#/session/abc', 'session abc'],
    ['#/progress', 'progress'],
    ['#/premium', 'premium'],
  ])('opens "%s", as the bot buttons link to it', (hash, text) => {
    window.location.hash = hash;
    render(<App />);
    expect(screen.getByText(text)).toBeDefined();
  });
});
