import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchCommand } from './voice';
import { ALARM_SECONDS, configureAudioSession, formatTimerStartAnnouncement, isRinging, MELODY_NOTES, MELODY_REPEATS, notifyTimerDone, playFeedback, primeAudio, ring, setMicListening, stopAlarm, subscribeRinging } from './alarm';
import { at } from './test-helpers';

interface FakeParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}
interface FakeOsc {
  type: string;
  frequency: { value: number };
  connect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}
interface FakeGain {
  gain: FakeParam;
  connect: ReturnType<typeof vi.fn>;
}
interface FakeCtx {
  state: string;
  currentTime: number;
  destination: { kind: string };
  resume: ReturnType<typeof vi.fn>;
}

/** A mocked AudioContext that records every oscillator and gain node (installed as the global `AudioContext`). */
function stubAudio(initialState = 'running') {
  const oscillators: FakeOsc[] = [];
  const gains: FakeGain[] = [];
  const contexts: FakeCtx[] = [];
  class FakeAudioContext implements FakeCtx {
    state = initialState;
    currentTime = 10;
    destination = { kind: 'destination' };
    resume = vi.fn(() => Promise.resolve());
    constructor() {
      contexts.push(this);
    }
    createOscillator() {
      const osc: FakeOsc = { type: 'sine', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      oscillators.push(osc);
      return osc;
    }
    createGain() {
      const g: FakeGain = {
        gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
        connect: vi.fn(),
      };
      gains.push(g);
      return g;
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext);
  return { oscillators, gains, contexts };
}

afterEach(() => {
  stopAlarm();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ring (the end-of-timer melody)', () => {
  it('plays the melody a few times: one oscillator per note, each started and stopped once', () => {
    const { oscillators, contexts } = stubAudio();
    ring();
    expect(oscillators).toHaveLength(MELODY_NOTES.length * MELODY_REPEATS);
    for (const o of oscillators) {
      expect(o.start).toHaveBeenCalledTimes(1);
      expect(o.stop).toHaveBeenCalledTimes(1);
      expect(o.type).toBe('triangle');
    }
    // The first repeat plays the notes in order, at the written pitches and times.
    MELODY_NOTES.forEach((n, i) => {
      expect(at(oscillators, i).frequency.value).toBeCloseTo(n.freq, 2);
    });
    const now = at(contexts, 0).currentTime;
    const starts = oscillators.map((o) => o.start.mock.calls[0]?.[0] as number);
    expect(Math.min(...starts)).toBeGreaterThanOrEqual(now);
    for (let i = 1; i < MELODY_NOTES.length; i++) expect(at(starts, i)).toBeGreaterThan(at(starts, i - 1));
  });

  it('is a short tune: one pass lasts 3 to 5 seconds, all passes together under 15', () => {
    const onePass = Math.max(...MELODY_NOTES.map((n) => n.at + n.length));
    expect(onePass).toBeGreaterThanOrEqual(3);
    expect(onePass).toBeLessThanOrEqual(5);
    expect(MELODY_REPEATS).toBeGreaterThanOrEqual(2);
    expect(MELODY_REPEATS).toBeLessThanOrEqual(4);
    expect(ALARM_SECONDS).toBeLessThan(15);
  });

  it('gives every note an attack ramp and a decay ramp (no clicks), through one master gain into the destination', () => {
    const { oscillators, gains, contexts } = stubAudio();
    ring();
    const [master, ...noteGains] = gains;
    expect(master?.connect).toHaveBeenCalledWith(at(contexts, 0).destination);
    expect(noteGains).toHaveLength(oscillators.length);
    for (const g of noteGains) {
      expect(g.gain.setValueAtTime).toHaveBeenCalledTimes(1);
      expect(g.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
      expect(g.gain.exponentialRampToValueAtTime).toHaveBeenCalledTimes(1);
      expect(g.connect).toHaveBeenCalledWith(master);
      const peak = (g.gain.linearRampToValueAtTime.mock.calls[0]?.[0] ?? 0) as number;
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThanOrEqual(0.5); // loud enough to hear in a kitchen, never full scale
    }
  });

  it('vibrates with the 300/150/300 pattern when available', () => {
    stubAudio();
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    ring();
    expect(vibrate).toHaveBeenCalledWith([300, 150, 300]);
    expect(vibrate).not.toHaveBeenCalledWith(0); // starting an alarm must not cancel its own vibration
  });

  it('vibrates even when there is no audio', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    expect(() => ring()).not.toThrow();
    expect(vibrate).toHaveBeenCalledWith([300, 150, 300]);
    expect(isRinging()).toBe(false);
  });

  it('is silent but fine when nothing is supported', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    vi.stubGlobal('navigator', {});
    expect(() => ring()).not.toThrow();
    expect(() => stopAlarm()).not.toThrow();
  });

  it('works with only the webkit-prefixed context', () => {
    vi.stubGlobal('AudioContext', undefined);
    const o: unknown[] = [];
    class W {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator() {
        const osc = { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
        o.push(osc);
        return osc;
      }
      createGain() {
        return { gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
      }
      resume = vi.fn(() => Promise.resolve());
    }
    vi.stubGlobal('webkitAudioContext', W);
    ring();
    expect(o).toHaveLength(MELODY_NOTES.length * MELODY_REPEATS);
  });

  it('never throws when the audio constructor throws', () => {
    vi.stubGlobal('AudioContext', function Blocked() {
      throw new Error('blocked');
    });
    vi.stubGlobal('navigator', { vibrate: () => true });
    expect(() => ring()).not.toThrow();
    expect(isRinging()).toBe(false);
  });

  it('never throws when vibrate throws or oscillator calls throw', () => {
    class Bad {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator() {
        throw new Error('nope');
      }
      createGain() {
        throw new Error('nope');
      }
      resume = () => Promise.reject(new Error('x'));
    }
    vi.stubGlobal('AudioContext', Bad);
    vi.stubGlobal('navigator', {
      vibrate: () => {
        throw new Error('no');
      },
    });
    expect(() => ring()).not.toThrow();
    expect(() => stopAlarm()).not.toThrow();
    expect(isRinging()).toBe(false);
  });

  it('resumes a suspended context (autoplay policy) and swallows a rejected resume', async () => {
    const resume = vi.fn(() => Promise.reject(new Error('gesture needed')));
    class Suspended {
      state = 'suspended';
      currentTime = 0;
      destination = {};
      resume = resume;
      createOscillator() {
        return { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      }
      createGain() {
        return { gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() };
      }
    }
    vi.stubGlobal('AudioContext', Suspended);
    expect(() => ring()).not.toThrow();
    expect(resume).toHaveBeenCalled();
    await Promise.resolve(); // no unhandled rejection
  });
});

describe('dismissing the alarm', () => {
  it('is ringing from ring() until stopAlarm(); stopping fades the master gain to zero and stops every oscillator', () => {
    const { oscillators, gains, contexts } = stubAudio();
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    expect(isRinging()).toBe(false);
    ring();
    expect(isRinging()).toBe(true);
    at(contexts, 0).currentTime = 11.5; // the person taps "dismiss" a second and a half in
    stopAlarm();
    expect(isRinging()).toBe(false);
    const master = at(gains, 0);
    expect(master.gain.cancelScheduledValues).toHaveBeenCalledWith(11.5);
    expect(master.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
    for (const o of oscillators) {
      expect(o.stop).toHaveBeenCalledTimes(2); // the scheduled end, then the early stop
      expect(o.stop.mock.calls[1]?.[0]).toBeLessThan(11.7);
    }
    expect(vibrate).toHaveBeenLastCalledWith(0); // the vibration stops too
  });

  it('stopAlarm with nothing playing is harmless', () => {
    stubAudio();
    expect(() => stopAlarm()).not.toThrow();
    expect(isRinging()).toBe(false);
  });

  it('ends by itself after the last repeat', () => {
    vi.useFakeTimers();
    stubAudio();
    ring();
    expect(isRinging()).toBe(true);
    vi.advanceTimersByTime((ALARM_SECONDS - 1) * 1000);
    expect(isRinging()).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(isRinging()).toBe(false);
  });

  it('tells subscribers when it starts and stops, and an unsubscribed one hears nothing', () => {
    stubAudio();
    const cb = vi.fn();
    const off = subscribeRinging(cb);
    ring();
    expect(cb).toHaveBeenCalledTimes(1);
    stopAlarm();
    expect(cb).toHaveBeenCalledTimes(2);
    off();
    ring();
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('a second ring replaces the first instead of stacking two melodies', () => {
    const { oscillators } = stubAudio();
    ring();
    const first = oscillators.slice();
    ring();
    expect(oscillators).toHaveLength(first.length * 2);
    for (const o of first) expect(o.stop).toHaveBeenCalledTimes(2); // silenced when the second began
    stopAlarm();
    expect(isRinging()).toBe(false);
  });
});

describe('playFeedback (voice command sounds)', () => {
  it.each([
    ['heard', 1],
    ['done', 2],
    ['blocked', 2],
  ] as const)('%s plays %d tone(s), each with an attack and a decay ramp, straight to the destination', (kind, count) => {
    const { oscillators, gains, contexts } = stubAudio();
    playFeedback(kind);
    expect(oscillators).toHaveLength(count);
    expect(gains).toHaveLength(count);
    for (const g of gains) {
      expect(g.gain.setValueAtTime).toHaveBeenCalledTimes(1);
      expect(g.gain.linearRampToValueAtTime).toHaveBeenCalledTimes(1);
      expect(g.gain.exponentialRampToValueAtTime).toHaveBeenCalledTimes(1);
      expect(g.connect).toHaveBeenCalledWith(at(contexts, 0).destination);
    }
    for (const o of oscillators) {
      expect(o.start).toHaveBeenCalledTimes(1);
      expect(o.stop).toHaveBeenCalledTimes(1);
      expect(['sine', 'triangle']).toContain(o.type); // plain tones, nothing that sounds like a word
    }
  });

  it('every sound is quiet and very short', () => {
    for (const kind of ['heard', 'done', 'blocked'] as const) {
      const { oscillators, gains, contexts } = stubAudio();
      playFeedback(kind);
      const now = at(contexts, 0).currentTime;
      for (const g of gains) expect(g.gain.linearRampToValueAtTime.mock.calls[0]?.[0] as number).toBeLessThanOrEqual(0.12);
      const end = Math.max(...oscillators.map((o) => o.stop.mock.calls[0]?.[0] as number));
      expect(end - now, `${kind} lasts under a third of a second`).toBeLessThan(0.33);
      vi.unstubAllGlobals();
    }
  });

  it('the feedback is much quieter than the alarm', () => {
    const { gains } = stubAudio();
    playFeedback('done');
    const feedbackPeak = Math.max(...gains.map((g) => g.gain.linearRampToValueAtTime.mock.calls[0]?.[0] as number));
    vi.unstubAllGlobals();
    const alarm = stubAudio();
    ring();
    const alarmPeak = Math.max(...alarm.gains.slice(1).map((g) => g.gain.linearRampToValueAtTime.mock.calls[0]?.[0] as number));
    expect(feedbackPeak).toBeLessThan(alarmPeak / 2);
  });

  it('the "blocked" sound is lower than the "heard" blip and falls', () => {
    const heard = stubAudio();
    playFeedback('heard');
    const heardHz = at(heard.oscillators, 0).frequency.value;
    vi.unstubAllGlobals();
    const blocked = stubAudio();
    playFeedback('blocked');
    const [a, b] = blocked.oscillators;
    expect(a?.frequency.value).toBeLessThan(heardHz / 2);
    expect(b?.frequency.value).toBeLessThan(a?.frequency.value ?? 0);
    vi.unstubAllGlobals();
    const done = stubAudio();
    playFeedback('done');
    expect(at(done.oscillators, 1).frequency.value, 'done rises').toBeGreaterThan(at(done.oscillators, 0).frequency.value);
  });

  it('a "heard" blip followed at once by "done" plays one after the other, never on top', () => {
    const { oscillators } = stubAudio();
    playFeedback('heard');
    playFeedback('done');
    expect(oscillators).toHaveLength(3);
    const heardEnd = at(oscillators, 0).stop.mock.calls[0]?.[0] as number;
    const doneStart = at(oscillators, 1).start.mock.calls[0]?.[0] as number;
    expect(doneStart).toBeGreaterThanOrEqual(heardEnd - 0.03);
  });

  it('a burst of commands does not pile up a long queue of sounds', () => {
    const { oscillators } = stubAudio();
    for (let i = 0; i < 30; i++) playFeedback('blocked');
    expect(oscillators.length).toBeLessThan(10);
  });

  it('does not make a sound, or a burst later, on a context that is not running (autoplay policy), but asks it to resume', () => {
    const { oscillators, contexts } = stubAudio('suspended');
    playFeedback('heard');
    expect(oscillators).toHaveLength(0);
    expect(at(contexts, 0).resume).toHaveBeenCalled();
  });

  it('is not an alarm: it neither rings, nor vibrates', () => {
    stubAudio();
    const vibrate = vi.fn(() => true);
    vi.stubGlobal('navigator', { vibrate });
    playFeedback('done');
    expect(isRinging()).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('never throws: no AudioContext, a constructor that throws, nodes that throw', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    expect(() => playFeedback('heard')).not.toThrow();
    vi.stubGlobal('AudioContext', function Blocked() {
      throw new Error('blocked');
    });
    expect(() => playFeedback('done')).not.toThrow();
    class Bad {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator() {
        throw new Error('nope');
      }
      createGain() {
        throw new Error('nope');
      }
    }
    vi.stubGlobal('AudioContext', Bad);
    expect(() => playFeedback('blocked')).not.toThrow();
  });

  it('an unknown kind from untyped code is ignored', () => {
    const { oscillators } = stubAudio();
    expect(() => playFeedback('beep' as never)).not.toThrow();
    expect(oscillators).toHaveLength(0);
  });
});

describe('primeAudio', () => {
  it('creates and resumes a context without making noise', () => {
    const { oscillators } = stubAudio('suspended');
    expect(() => primeAudio()).not.toThrow();
    expect(oscillators).toHaveLength(0);
  });

  it('does not throw without audio support', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    expect(() => primeAudio()).not.toThrow();
  });
});

describe('formatTimerStartAnnouncement & notifyTimerDone', () => {
  it('formats minutes, single minute, seconds, and mixed durations in Hebrew', () => {
    expect(formatTimerStartAnnouncement(60)).toBe('הזמן נקבע לדקה אחת');
    expect(formatTimerStartAnnouncement(300)).toBe('הזמן נקבע ל-5 דקות');
    expect(formatTimerStartAnnouncement(45)).toBe('הזמן נקבע ל-45 שניות');
    expect(formatTimerStartAnnouncement(90)).toBe('הזמן נקבע לדקה אחת ו-30 שניות');
  });

  it('the spoken announcement contains no voice command word (the microphone must not hear a command in it)', () => {
    for (const seconds of [1, 45, 60, 90, 300, 600, 3725]) expect(matchCommand(formatTimerStartAnnouncement(seconds))).toBeNull();
  });

  it('sends a Notification when granted even while document is visible (WakeLock active)', () => {
    const calls: unknown[][] = [];
    class FakeNotif {
      static permission = 'granted';
      readonly title: unknown;
      constructor(...args: unknown[]) {
        this.title = args[0];
        calls.push(args);
      }
    }
    vi.stubGlobal('Notification', FakeNotif);
    vi.stubGlobal('navigator', {});
    notifyTimerDone(['שלב 1: 5 דק׳']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe('הטיימר הסתיים!');
    expect(calls[0]?.[1]).toEqual(expect.objectContaining({ body: 'שלב 1: 5 דק׳' }));
  });
});

describe('audio session while the microphone listens', () => {
  const session = { type: 'auto' };
  beforeEach(() => {
    session.type = 'auto';
    vi.stubGlobal('navigator', { audioSession: session });
  });
  afterEach(() => {
    setMicListening(false);
    vi.unstubAllGlobals();
  });

  it('primeAudio sets playback when the microphone is off', () => {
    stubAudio('suspended');
    primeAudio();
    expect(session.type).toBe('playback');
  });

  it('primeAudio never switches to playback while the microphone listens (it can end recognition on iOS)', () => {
    stubAudio('suspended');
    setMicListening(true);
    session.type = 'play-and-record';
    primeAudio();
    expect(session.type).toBe('play-and-record');
    session.type = 'auto';
    primeAudio();
    expect(session.type).toBe('play-and-record');
  });

  it('configureAudioSession("playback") is raised to play-and-record while listening, and plain again afterwards', () => {
    setMicListening(true);
    expect(configureAudioSession('playback')).toBe(true);
    expect(session.type).toBe('play-and-record');
    setMicListening(false);
    configureAudioSession('playback');
    expect(session.type).toBe('playback');
  });

  it('auto hands the session back to the system', () => {
    configureAudioSession('playback');
    expect(configureAudioSession('auto')).toBe(true);
    expect(session.type).toBe('auto');
  });

  it('is silent without an audio session', () => {
    vi.stubGlobal('navigator', {});
    setMicListening(true);
    expect(() => primeAudio()).not.toThrow();
    expect(configureAudioSession('auto')).toBe(false);
  });
});
