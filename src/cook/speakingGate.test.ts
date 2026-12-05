import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSpeakingNow, resetSpeakingGate, SPEAKING_TAIL_MS, speakingEnded, speakingStarted, stopSpeakingGate } from './speakingGate';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
  resetSpeakingGate();
});
afterEach(() => {
  resetSpeakingGate();
  vi.useRealTimers();
});

describe('speaking gate', () => {
  it('is open (not speaking) when idle', () => {
    expect(isSpeakingNow()).toBe(false);
  });

  it('closes on start, stays closed while speaking and for ~700ms after the end', () => {
    speakingStarted();
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(20_000);
    expect(isSpeakingNow()).toBe(true);
    speakingEnded();
    expect(SPEAKING_TAIL_MS).toBe(700);
    vi.advanceTimersByTime(SPEAKING_TAIL_MS - 1);
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isSpeakingNow()).toBe(false);
  });

  it('a second utterance that starts before the first one ends keeps the gate closed until both ended', () => {
    speakingStarted();
    speakingStarted();
    speakingEnded();
    vi.advanceTimersByTime(5000);
    expect(isSpeakingNow()).toBe(true);
    speakingEnded();
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(SPEAKING_TAIL_MS);
    expect(isSpeakingNow()).toBe(false);
  });

  it('an end without a start does not leave the gate stuck', () => {
    speakingEnded();
    vi.advanceTimersByTime(SPEAKING_TAIL_MS);
    expect(isSpeakingNow()).toBe(false);
    speakingStarted();
    speakingEnded();
    vi.advanceTimersByTime(SPEAKING_TAIL_MS);
    expect(isSpeakingNow()).toBe(false);
  });

  it('stopSpeakingGate (a cancelled readout) ends every open utterance and starts the tail', () => {
    speakingStarted();
    speakingStarted();
    stopSpeakingGate();
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(SPEAKING_TAIL_MS);
    expect(isSpeakingNow()).toBe(false);
  });

  it('a readout whose end event never arrives (a browser bug) cannot silence the microphone forever', () => {
    speakingStarted();
    vi.advanceTimersByTime(60_000);
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(3 * 60_000);
    expect(isSpeakingNow()).toBe(false);
  });
});
