import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  configureAudioSession,
  findHebrewVoice,
  isSpeechSupported,
  primeSpeech,
  resetSpeechStateForTests,
  scoreHebrewVoice,
  speakStepText,
  stopSpeaking,
  warmUpSpeechVoices,
} from './speech';
import { isSpeakingNow, SPEAKING_TAIL_MS } from './speakingGate';
import { at } from './test-helpers';

interface FakeUtterance {
  text: string;
  lang: string;
  rate: number;
  volume: number;
  voice?: SpeechSynthesisVoice | null;
  onend?: (() => void) | null;
  onerror?: (() => void) | null;
}

function stubSpeech(opts: { speaking?: boolean; pending?: boolean; paused?: boolean; voices?: Partial<SpeechSynthesisVoice>[] } = {}) {
  const utterances: FakeUtterance[] = [];
  const cancel = vi.fn();
  const resume = vi.fn();
  const getVoices = vi.fn(() => (opts.voices ?? []) as SpeechSynthesisVoice[]);
  const speak = vi.fn((u: FakeUtterance) => {
    utterances.push(u);
  });
  class FakeUtteranceImpl implements FakeUtterance {
    text: string;
    lang = '';
    rate = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text = '') {
      this.text = text;
    }
  }
  const synth = {
    speaking: opts.speaking ?? false,
    pending: opts.pending ?? false,
    paused: opts.paused ?? false,
    cancel,
    resume,
    getVoices,
    speak,
    addEventListener: vi.fn(),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtteranceImpl);
  return { synth, cancel, resume, getVoices, speak, utterances };
}

afterEach(() => {
  resetSpeechStateForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('isSpeechSupported', () => {
  it('returns false when speechSynthesis or SpeechSynthesisUtterance is unavailable', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);
    expect(isSpeechSupported()).toBe(false);

    vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak: vi.fn() });
    expect(isSpeechSupported()).toBe(false);
  });

  it('returns true when both speechSynthesis and SpeechSynthesisUtterance exist', () => {
    stubSpeech();
    expect(isSpeechSupported()).toBe(true);
  });
});

describe('speakStepText', () => {
  it('returns false without throwing when speech is unsupported', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);
    expect(speakStepText('לערבב את הבלילה', 1)).toBe(false);
  });

  it('returns false for empty or whitespace-only text without calling speak', () => {
    const { cancel, speak } = stubSpeech();
    expect(speakStepText('', 1)).toBe(false);
    expect(speakStepText('   \n\t  ', 2)).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });

  it('does NOT call cancel() when idle (iOS Safari fix) and selects Hebrew Carmit voice when available', () => {
    const carmit = { name: 'Carmit', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    const samantha = { name: 'Samantha', lang: 'en-US', localService: true } as SpeechSynthesisVoice;
    const { cancel, speak, utterances } = stubSpeech({ voices: [samantha, carmit] });

    expect(speakStepText('ללוש 5 דקות', 3)).toBe(true);
    expect(cancel).not.toHaveBeenCalled();
    expect(speak).toHaveBeenCalledTimes(1);
    const u = at(utterances, 0);
    expect(u.text).toBe('שלב 3: ללוש 5 דקות');
    expect(u.lang).toBe('he-IL');
    expect(u.rate).toBe(0.95);
    expect(u.voice).toBe(carmit);
  });

  it('cancels ongoing speech and delays speak by 60ms when already speaking (iOS async cancel fix)', () => {
    vi.useFakeTimers();
    const { cancel, speak, utterances } = stubSpeech({ speaking: true });

    expect(speakStepText('לערבב היטב', 2)).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(at(utterances, 0).text).toBe('שלב 2: לערבב היטב');
  });

  it('resumes paused speechSynthesis and fires onStart / onEnd callbacks', () => {
    const { resume, utterances } = stubSpeech({ paused: true });
    const onStart = vi.fn();
    const onEnd = vi.fn();

    expect(speakStepText('להגיש חם', undefined, { onStart, onEnd })).toBe(true);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();

    at(utterances, 0).onend?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('returns false without throwing if speechSynthesis.speak throws', () => {
    stubSpeech();
    vi.stubGlobal('speechSynthesis', {
      speaking: false,
      pending: false,
      cancel: vi.fn(),
      speak: () => {
        throw new Error('blocked');
      },
    });
    expect(() => speakStepText('לערבב', 1)).not.toThrow();
  });
});

describe('warmUpSpeechVoices & primeSpeech', () => {
  it('warms up getVoices and primes speechSynthesis once with silent utterance', () => {
    const { getVoices, speak, utterances } = stubSpeech();
    warmUpSpeechVoices();
    expect(getVoices).toHaveBeenCalled();

    primeSpeech();
    expect(speak).toHaveBeenCalledTimes(1);
    expect(at(utterances, 0).volume).toBe(0);

    // Second prime is a no-op
    primeSpeech();
    expect(speak).toHaveBeenCalledTimes(1);
  });
});

describe('stopSpeaking', () => {
  it('calls speechSynthesis.cancel safely', () => {
    const { cancel } = stubSpeech();
    stopSpeaking();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('does not throw when speechSynthesis is missing or cancel throws', () => {
    vi.stubGlobal('speechSynthesis', undefined);
    expect(() => stopSpeaking()).not.toThrow();
    vi.stubGlobal('speechSynthesis', {
      cancel: () => {
        throw new Error('fail');
      },
    });
    expect(() => stopSpeaking()).not.toThrow();
  });
});

describe('scoreHebrewVoice & findHebrewVoice (best quality voice ranking)', () => {
  it('prefers Siri and Enhanced/Natural Hebrew voices over compact Carmit', () => {
    const compactCarmit = { name: 'Carmit', voiceURI: 'com.apple.ttsbundle.Carmit-compact', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    const enhancedCarmit = { name: 'Carmit (Enhanced)', voiceURI: 'com.apple.voice.enhanced.he-IL.Carmit', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    const siriHebrew = { name: 'Carmit (Siri)', voiceURI: 'com.apple.ttsbundle.siri_female_he-IL_compact', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    const naturalOnline = { name: 'Microsoft Avri Online (Natural) - Hebrew (Israel)', voiceURI: 'Microsoft Avri Online (Natural)', lang: 'he-IL', localService: false } as SpeechSynthesisVoice;

    expect(scoreHebrewVoice(siriHebrew)).toBeGreaterThan(scoreHebrewVoice(enhancedCarmit));
    expect(scoreHebrewVoice(enhancedCarmit)).toBeGreaterThan(scoreHebrewVoice(compactCarmit));

    const { synth } = stubSpeech({ voices: [compactCarmit, enhancedCarmit, siriHebrew] });
    expect(findHebrewVoice(synth)).toBe(siriHebrew);

    const { synth: edgeSynth } = stubSpeech({ voices: [compactCarmit, naturalOnline] });
    expect(findHebrewVoice(edgeSynth)).toBe(naturalOnline);
  });
});

describe('configureAudioSession', () => {
  it('does not bind compact Carmit voice object on iPhone so OS prefers the highest quality configured voice', () => {
    const compactCarmit = { name: 'Carmit', voiceURI: 'com.apple.ttsbundle.Carmit-compact', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 });
    const { utterances } = stubSpeech({ voices: [compactCarmit] });

    expect(speakStepText('לערבב הכל', 1)).toBe(true);
    expect(at(utterances, 0).voice).toBeNull();
    expect(at(utterances, 0).lang).toBe('he-IL');
  });

  it('plays neural TTS audio via Web Audio when provided and falls back to Web Speech when neural returns null', async () => {
    const compactCarmit = { name: 'Carmit', voiceURI: 'compact', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone)', maxTouchPoints: 5 });
    const { speak, utterances } = stubSpeech({ voices: [compactCarmit] });

    const playedBuffers: number[] = [];
    const fakeSource = {
      buffer: null as unknown,
      onended: null as (() => void) | null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(() => {
        playedBuffers.push(1);
      }),
      stop: vi.fn(),
    };
    const pcmBytes = new Uint8Array([0, 16, 0, -16 & 255]); // 2 PCM samples
    const pcmBase64 = btoa(String.fromCharCode(...pcmBytes));
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator = vi.fn();
      createGain = vi.fn();
      createBuffer = vi.fn((_ch: number, len: number) => ({
        getChannelData: () => new Float32Array(len),
      }));
      createBufferSource = vi.fn(() => fakeSource);
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);

    const onStart = vi.fn();
    const ok = speakStepText(
      'טורפים ביצים',
      1,
      { onStart },
      { synthesizeNeural: async () => ({ audio: pcmBase64, mimeType: 'audio/L16;codec=pcm;rate=24000', sampleRate: 24000 }) },
    );
    expect(ok).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(playedBuffers).toHaveLength(1);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();

    // Fallback when neural synthesis returns null:
    speakStepText('מערבבים קמח', 2, undefined, { synthesizeNeural: async () => null });
    await new Promise((r) => setTimeout(r, 0));
    expect(speak).toHaveBeenCalledTimes(1);
    expect(at(utterances, 0).text).toBe('שלב 2: מערבבים קמח');
  });

  it('sets navigator.audioSession.type when available and returns false safely when missing', () => {
    vi.stubGlobal('navigator', {});
    expect(configureAudioSession('playback')).toBe(false);

    const audioSession = { type: 'auto' };
    vi.stubGlobal('navigator', { audioSession });
    expect(configureAudioSession('playback')).toBe(true);
    expect(audioSession.type).toBe('playback');
    expect(configureAudioSession('play-and-record')).toBe(true);
    expect(audioSession.type).toBe('play-and-record');
  });
});

describe('speaking gate (the microphone ignores the readout)', () => {
  it('Web Speech: the gate is closed from the start of the utterance until ~700ms after it ends', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    const { utterances } = stubSpeech();
    expect(isSpeakingNow()).toBe(false);

    expect(speakStepText('לצאת ממצב בישול? סיום', 2)).toBe(true);
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(isSpeakingNow()).toBe(true);

    at(utterances, 0).onend?.();
    vi.advanceTimersByTime(699);
    expect(isSpeakingNow()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(isSpeakingNow()).toBe(false);
  });

  it('Web Speech: an utterance error ends the window too', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    const { utterances } = stubSpeech();
    speakStepText('טיימר', undefined);
    expect(isSpeakingNow()).toBe(true);
    at(utterances, 0).onerror?.();
    vi.advanceTimersByTime(700);
    expect(isSpeakingNow()).toBe(false);
  });

  it('Web Speech: replacing a readout while another one is cancelled does not leave the gate stuck', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    const { utterances } = stubSpeech({ speaking: true });
    speakStepText('שלב ראשון', undefined);
    vi.advanceTimersByTime(60);
    speakStepText('שלב שני', undefined);
    vi.advanceTimersByTime(60);
    for (const u of utterances) u.onend?.();
    vi.advanceTimersByTime(700);
    expect(isSpeakingNow()).toBe(false);
  });

  it('neural audio: closed while the buffer plays, open ~700ms after it ends', async () => {
    const compactCarmit = { name: 'Carmit', voiceURI: 'compact', lang: 'he-IL', localService: true } as SpeechSynthesisVoice;
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone)', maxTouchPoints: 5 });
    stubSpeech({ voices: [compactCarmit] });
    const fakeSource = { buffer: null as unknown, onended: null as (() => void) | null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
    const pcmBase64 = btoa(String.fromCharCode(0, 16, 0, 240));
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator = vi.fn();
      createGain = vi.fn();
      createBuffer = vi.fn((_ch: number, len: number) => ({ getChannelData: () => new Float32Array(len) }));
      createBufferSource = vi.fn(() => fakeSource);
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);

    speakStepText('טורפים ביצים', 1, undefined, {
      synthesizeNeural: async () => ({ audio: pcmBase64, mimeType: 'audio/L16;codec=pcm;rate=24000', sampleRate: 24000 }),
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(fakeSource.start).toHaveBeenCalledTimes(1);
    expect(isSpeakingNow()).toBe(true);

    fakeSource.onended?.();
    expect(isSpeakingNow()).toBe(true); // the room still echoes
    await new Promise((r) => setTimeout(r, SPEAKING_TAIL_MS + 50));
    expect(isSpeakingNow()).toBe(false);
  });

  it('stopSpeaking() ends the window (after the tail)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    stubSpeech();
    speakStepText('לערבב', undefined);
    expect(isSpeakingNow()).toBe(true);
    stopSpeaking();
    vi.advanceTimersByTime(700);
    expect(isSpeakingNow()).toBe(false);
  });
});
