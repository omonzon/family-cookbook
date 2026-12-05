/** 'auto' hands the session back to the system (on leaving cook mode). */
export type AudioSessionMode = 'playback' | 'play-and-record' | 'auto';

let micListening = false;

/**
 * Tells the audio code whether the microphone is listening. While it is, the session is never switched
 * to 'playback': on iOS that ends the recognition that is using the microphone.
 */
export function setMicListening(listening: boolean): void {
  micListening = listening;
}

/**
 * Configures the WebKit Audio Session (`navigator.audioSession.type`) when supported (iOS 16.4+),
 * allowing step readout and alarms to play through the media channel rather than ambient/ringer
 * (bypassing the hardware silent switch on supported devices). While the microphone listens, a request
 * for 'playback' becomes 'play-and-record' (see `setMicListening`). Returns true if applied.
 */
export function configureAudioSession(mode: AudioSessionMode = 'playback'): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & { audioSession?: { type?: string } };
    if (!nav.audioSession || typeof nav.audioSession !== 'object') return false;
    const applied: AudioSessionMode = mode === 'playback' && micListening ? 'play-and-record' : mode;
    nav.audioSession.type = applied;
    return nav.audioSession.type === applied;
  } catch {
    return false;
  }
}

/**
 * The sounds of cook mode, all synthesized with WebAudio (no audio files):
 *  - the "timer finished" alert: a short melody (about 3 seconds, played a few times at most, until
 *    the person dismisses it) plus a vibration;
 *  - the voice feedback blips (see `playFeedback`): quiet tones, never words.
 * Every browser API is feature-detected and every call is guarded, so nothing here throws, whatever
 * the device supports. Browsers with an autoplay policy (iOS above all) only let a context make sound
 * once it was created or resumed inside a user gesture: `primeAudio()` is called from the taps that
 * lead to a sound (starting a timer, turning the voice control on).
 */

interface AudioParamLike {
  value: number;
  setValueAtTime?(v: number, t: number): unknown;
  linearRampToValueAtTime?(v: number, t: number): unknown;
  exponentialRampToValueAtTime?(v: number, t: number): unknown;
  cancelScheduledValues?(t: number): unknown;
}

interface AudioNodeLike {
  connect(dest: unknown): unknown;
}

interface OscillatorLike extends AudioNodeLike {
  type: string;
  frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

interface GainLike extends AudioNodeLike {
  gain: AudioParamLike;
}

interface AudioBufferSourceLike {
  buffer: unknown;
  connect(dest: unknown): unknown;
  start(when?: number): void;
  stop(when?: number): void;
  disconnect?(): void;
  onended: (() => void) | null;
}

interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioContextLike {
  state?: string;
  currentTime: number;
  destination: unknown;
  sampleRate?: number;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
  createBuffer?(numOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource?(): AudioBufferSourceLike;
  resume?(): Promise<void> | void;
}

type AudioContextCtor = new () => AudioContextLike;

let cached: { ctor: AudioContextCtor; ctx: AudioContextLike } | null = null;

function getContext(): AudioContextLike | null {
  const g = globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  const ctor = g.AudioContext ?? g.webkitAudioContext;
  if (typeof ctor !== 'function') return null;
  if (cached?.ctor === ctor) return cached.ctx;
  try {
    const ctx = new ctor();
    cached = { ctor, ctx };
    return ctx;
  } catch {
    return null;
  }
}

function resumeIfSuspended(ctx: AudioContextLike): void {
  try {
    if (ctx.state === 'suspended') {
      const p = ctx.resume?.();
      if (p && typeof (p as Promise<void>).catch === 'function') (p as Promise<void>).catch(() => undefined);
    }
  } catch {
    // ignore
  }
}

/**
 * Call from a user gesture (a timer starting, the voice control turning on) so that browsers
 * with an autoplay policy let the sounds play later. Silent; never throws.
 */
export function primeAudio(): void {
  try {
    configureAudioSession('playback');
    const ctx = getContext();
    if (ctx) resumeIfSuspended(ctx);
  } catch {
    // ignore
  }
}

/** Returns the shared unlocked Web Audio context so neural TTS playback shares the gesture-primed session. */
export function getSharedAudioContext(): AudioContextLike | null {
  try {
    const ctx = getContext();
    if (ctx) resumeIfSuspended(ctx);
    return ctx;
  } catch {
    return null;
  }
}

interface Tone {
  /** Hz. */
  freq: number;
  /** Start, in audio-clock seconds (for `FEEDBACK_TONES`: the offset from the start of the sound). */
  at: number;
  /** Seconds from start to silence. */
  length: number;
  /** Loudest gain, 0..1. */
  peak: number;
  type?: 'sine' | 'triangle' | 'square';
}

const ATTACK_S = 0.015;
const FLOOR = 0.0001;

/** One note: an oscillator through its own gain, with a quick attack and an exponential decay so it never clicks. */
function scheduleTone(ctx: AudioContextLike, out: unknown, t: Tone): OscillatorLike {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = t.type ?? 'sine';
  osc.frequency.value = t.freq;
  gain.gain.setValueAtTime?.(FLOOR, t.at);
  gain.gain.linearRampToValueAtTime?.(t.peak, t.at + ATTACK_S);
  gain.gain.exponentialRampToValueAtTime?.(FLOOR, t.at + t.length);
  osc.connect(gain);
  gain.connect(out);
  osc.start(t.at);
  osc.stop(t.at + t.length + 0.02);
  return osc;
}

// --- The end-of-timer melody ---

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;

/** A bright rising arpeggio, a short answer, and a held top note: about 3.3 seconds. */
export const MELODY_NOTES: readonly { freq: number; at: number; length: number }[] = [
  { freq: C5, at: 0, length: 0.4 },
  { freq: E5, at: 0.3, length: 0.4 },
  { freq: G5, at: 0.6, length: 0.4 },
  { freq: C6, at: 0.9, length: 0.7 },
  { freq: G5, at: 1.5, length: 0.4 },
  { freq: E5, at: 1.8, length: 0.4 },
  { freq: G5, at: 2.1, length: 0.4 },
  { freq: C6, at: 2.4, length: 1.0 },
];
/** The melody is played this many times at most; dismissing it stops it sooner. */
export const MELODY_REPEATS = 3;
const MELODY_GAP_S = 1.2;
const MELODY_PEAK = 0.28;
const MASTER_GAIN = 0.8;
const STOP_FADE_S = 0.05;

const melodyEnd = Math.max(...MELODY_NOTES.map((n) => n.at + n.length));
/** Seconds from the first note to the end of the last repeat. */
export const ALARM_SECONDS = MELODY_REPEATS * melodyEnd + (MELODY_REPEATS - 1) * MELODY_GAP_S;

let active: { stop: () => void } | null = null;
let endTimer: ReturnType<typeof setTimeout> | null = null;
const ringListeners = new Set<() => void>();

function notifyRinging(): void {
  for (const cb of [...ringListeners]) {
    try {
      cb();
    } catch {
      // a broken subscriber must not break the alarm
    }
  }
}

/** True while the melody is playing (it ends by itself, or on `stopAlarm()`). For `useSyncExternalStore`. */
export function isRinging(): boolean {
  return active !== null;
}

export function subscribeRinging(cb: () => void): () => void {
  ringListeners.add(cb);
  return () => {
    ringListeners.delete(cb);
  };
}

function clearActive(): void {
  if (endTimer !== null) clearTimeout(endTimer);
  endTimer = null;
  const was = active;
  active = null;
  if (was) notifyRinging();
}

function playMelody(): void {
  const ctx = getContext();
  if (!ctx) return;
  resumeIfSuspended(ctx);
  const master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.05;
  const oscillators: OscillatorLike[] = [];
  for (let r = 0; r < MELODY_REPEATS; r++) {
    const base = t0 + r * (melodyEnd + MELODY_GAP_S);
    for (const n of MELODY_NOTES) {
      oscillators.push(scheduleTone(ctx, master, { freq: n.freq, at: base + n.at, length: n.length, peak: MELODY_PEAK, type: 'triangle' }));
    }
  }
  active = {
    stop() {
      try {
        const now = ctx.currentTime;
        // Fade the whole melody out in a few milliseconds (no click), then let every oscillator go.
        master.gain.cancelScheduledValues?.(now);
        master.gain.setValueAtTime?.(master.gain.value, now);
        master.gain.linearRampToValueAtTime?.(0, now + STOP_FADE_S);
        for (const osc of oscillators) {
          try {
            osc.stop(now + STOP_FADE_S + 0.01);
          } catch {
            // already stopped
          }
        }
      } catch {
        // audio is a nicety
      }
    },
  };
  endTimer = setTimeout(clearActive, Math.ceil((ALARM_SECONDS + 0.3) * 1000));
  notifyRinging();
}

// --- Voice feedback: three tiny tones ---

export type FeedbackKind = 'heard' | 'done' | 'blocked';

/**
 * Quiet tones, a fifth or so of the alarm's loudness and under a third of a second, so the
 * microphone (still listening) neither hears them as speech nor has much to hear at all:
 *  - heard: one short high blip, "I caught a command";
 *  - done: two quick notes going up, "it was carried out";
 *  - blocked: two low notes going down, "I heard it but cannot do that" (timer already running, no
 *    timer in this step, already at the first or last step).
 */
export const FEEDBACK_TONES: Record<FeedbackKind, readonly Tone[]> = {
  heard: [{ freq: 880, at: 0, length: 0.06, peak: 0.07, type: 'sine' }],
  done: [
    { freq: 660, at: 0, length: 0.07, peak: 0.08, type: 'sine' },
    { freq: 990, at: 0.08, length: 0.1, peak: 0.08, type: 'sine' },
  ],
  blocked: [
    { freq: 220, at: 0, length: 0.11, peak: 0.1, type: 'triangle' },
    { freq: 165, at: 0.12, length: 0.14, peak: 0.1, type: 'triangle' },
  ],
};

/** A feedback sound waits for the one before it (so "heard" then "done" do not overlap) but never queues for long. */
const FEEDBACK_MAX_BACKLOG_S = 0.6;
const FEEDBACK_GAP_S = 0.03;
let feedbackQueue: { ctx: AudioContextLike; freeAt: number } | null = null;

/**
 * Plays one voice-feedback sound. The caller plays it only while the voice control is on. It stays
 * silent (and never throws) without WebAudio, and on a context the browser has not let run yet,
 * rather than playing the sound late in a burst.
 */
export function playFeedback(kind: FeedbackKind): void {
  try {
    const tones = FEEDBACK_TONES[kind] as readonly Tone[] | undefined;
    if (!tones) return;
    const ctx = getContext();
    if (!ctx) return;
    resumeIfSuspended(ctx);
    if (ctx.state !== undefined && ctx.state !== 'running') return;
    if (feedbackQueue?.ctx !== ctx) feedbackQueue = { ctx, freeAt: 0 };
    const now = ctx.currentTime;
    if (feedbackQueue.freeAt - now > FEEDBACK_MAX_BACKLOG_S) return;
    const start = Math.max(now + 0.01, feedbackQueue.freeAt);
    let end = start;
    for (const t of tones) {
      scheduleTone(ctx, ctx.destination, { ...t, at: start + t.at });
      end = Math.max(end, start + t.at + t.length);
    }
    feedbackQueue.freeAt = end + FEEDBACK_GAP_S;
  } catch {
    // sound is a nicety
  }
}

function buzz(): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & { vibrate?: (pattern: number | number[]) => boolean };
  if (typeof nav.vibrate === 'function') nav.vibrate([300, 150, 300]);
}

function stopMelody(): void {
  try {
    const was = active;
    clearActive();
    was?.stop();
  } catch {
    // ignore
  }
}

/** The timer finished: vibrate and play the melody (a new alarm replaces one still playing). Never throws. */
export function ring(): void {
  try {
    buzz();
  } catch {
    // vibration is a nicety
  }
  try {
    stopMelody();
    playMelody();
  } catch {
    // audio is a nicety
  }
}

/** The person dismissed the alarm (or left the page): silence the melody and the vibration. Never throws. */
export function stopAlarm(): void {
  stopMelody();
  try {
    if (typeof navigator !== 'undefined') (navigator as Navigator & { vibrate?: (p: number | number[]) => boolean }).vibrate?.(0);
  } catch {
    // ignore
  }
}

/** Prompts for notification permission when a timer starts, so background completion can notify. Never throws. */
export function requestTimerNotificationPermission(): void {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default' && typeof Notification.requestPermission === 'function') {
      void Promise.resolve(Notification.requestPermission()).catch(() => {});
    }
  } catch {
    // notifications are a nicety
  }
}

/** Formats the Hebrew spoken/status announcement when a timer starts. */
export function formatTimerStartAnnouncement(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  if (s >= 60 && s % 60 === 0) {
    const mins = Math.round(s / 60);
    return mins === 1 ? 'הזמן נקבע לדקה אחת' : `הזמן נקבע ל-${mins} דקות`;
  }
  if (s < 60) {
    return `הזמן נקבע ל-${s} שניות`;
  }
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins === 1 ? 'הזמן נקבע לדקה אחת' : `הזמן נקבע ל-${mins} דקות`} ו-${rem} שניות`;
}

/** Shows a system notification when a timer finishes (including while WakeLock keeps Cook Mode visible). Never throws. */
export function notifyTimerDone(labels: readonly string[]): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    const title = 'הטיימר הסתיים!';
    const body = labels.join(', ');
    const icon = '/icons/icon-192.png';
    const fallback = () => {
      try {
        new Notification(title, { body, icon });
      } catch {
        // ignore
      }
    };
    if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistration === 'function') {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            return reg.showNotification(title, { body, icon, tag: 'cookbook-timer' });
          }
          fallback();
        })
        .catch(fallback);
    } else {
      fallback();
    }
  } catch {
    // notifications are a nicety
  }
}
