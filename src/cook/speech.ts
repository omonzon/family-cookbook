import { configureAudioSession, getSharedAudioContext, type AudioSessionMode } from './alarm';
import { resetSpeakingGate, speakingEnded, speakingStarted, stopSpeakingGate } from './speakingGate';

/**
 * Text-to-speech readout for cooking steps & ingredients.
 * Combines:
 * 1. Neural Gemini TTS via Worker (`/ai/tts`) or personal Gemini key for iOS/iPadOS & low-tier WebKit
 *    voices (since iOS Safari does not expose Siri voices to Web Speech `getVoices()` and only lists
 *    compact `Carmit`), decoded and played through the shared Web Audio `AudioContext` + in-memory cache.
 * 2. Quality-ranked Web Speech Synthesis fallback (Siri / Enhanced / Premium / Natural / Google). On
 *    Apple touch devices with only basic/compact `Carmit`, leaves `utterance.voice` unset with
 *    `lang = 'he-IL'` so iOS uses its best system-configured voice rather than forcing compact Carmit.
 * 3. Audio session configuration (`navigator.audioSession.type`) + 60ms iOS cancel delay + retention.
 */

export { configureAudioSession, type AudioSessionMode };

export interface SpeakCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onBlocked?: () => void;
  onNoHebrewVoice?: () => void;
}

export interface NeuralTtsAudio {
  audio: string;
  mimeType: string;
  sampleRate: number;
}

export interface SpeakOptions {
  audioMode?: AudioSessionMode;
  /** Optional custom neural TTS provider (tests). */
  synthesizeNeural?: (spokenText: string, signal: AbortSignal) => Promise<NeuralTtsAudio | null>;
  /** The book being cooked from: the Worker checks the caller is a member of it (S7). */
  familyId?: string;
}

interface ActiveAudioPlayback {
  stop: () => void;
}

const MAX_TTS_CACHE = 40;
const ttsCache = new Map<string, NeuralTtsAudio>();
const ttsInflight = new Map<string, Promise<NeuralTtsAudio | null>>();

let activeUtterance: SpeechSynthesisUtterance | null = null;
let activeAudio: ActiveAudioPlayback | null = null;
let activeAbort: AbortController | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let voicesWarmedUp = false;
let speechPrimed = false;

export function isAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/** True when the browser exposes either Web Speech Synthesis or Web Audio playback. */
export function isSpeechSupported(): boolean {
  const hasWebSpeech =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(window.speechSynthesis) &&
    typeof SpeechSynthesisUtterance === 'function';
  if (hasWebSpeech) return true;
  const g = globalThis as unknown as { AudioContext?: unknown; webkitAudioContext?: unknown };
  return typeof g.AudioContext === 'function' || typeof g.webkitAudioContext === 'function';
}

function hasWebSpeechApi(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    Boolean(window.speechSynthesis) &&
    typeof SpeechSynthesisUtterance === 'function'
  );
}

const HEBREW_LANG_RE = /^(he|iw)([-_]|$)/i;
const HEBREW_NAME_RE = /carmit|כרמית|avri|hila|עברית|hebrew/i;

export function isHebrewVoice(v: Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'voiceURI'>): boolean {
  return HEBREW_LANG_RE.test(v.lang ?? '') || HEBREW_NAME_RE.test(v.name ?? '') || HEBREW_NAME_RE.test(v.voiceURI ?? '');
}

/**
 * Ranks installed Hebrew voices by quality so iOS/iPadOS Siri and Enhanced/Premium voices,
 * Microsoft Natural/Online voices, and Google voices beat compact offline fallback voices.
 */
export function scoreHebrewVoice(v: Pick<SpeechSynthesisVoice, 'lang' | 'name' | 'voiceURI' | 'default'>): number {
  if (!isHebrewVoice(v)) return -1;
  const id = `${v.name ?? ''} ${v.voiceURI ?? ''}`.toLowerCase();
  let score = /^he[-_]il$/i.test(v.lang ?? '') ? 15 : 10;

  if (/compact|espeak|pico/i.test(id)) score -= 25;
  if (/siri|סירי/i.test(id)) score += 140;
  if (/premium|enhanced|משופר|neural|natural|wavenet|chirp|studio|online/i.test(id)) score += 100;
  if (/avri|hila/i.test(id)) score += 60;
  if (/google/i.test(id)) score += 50;
  if (/carmit|כרמית/i.test(id)) score += 30;
  if (v.default) score += 5;

  return score;
}

/** Finds the highest-quality available Hebrew voice (Siri / Enhanced / Natural / Carmit). */
export function findHebrewVoice(synth: Pick<SpeechSynthesis, 'getVoices'>): SpeechSynthesisVoice | null {
  try {
    if (typeof synth.getVoices !== 'function') return null;
    const voices = synth.getVoices();
    if (!Array.isArray(voices) || voices.length === 0) return null;
    let best: SpeechSynthesisVoice | null = null;
    let bestScore = -1;
    for (const v of voices) {
      const s = scoreHebrewVoice(v);
      if (s > bestScore) {
        bestScore = s;
        best = v;
      }
    }
    return best;
  } catch {
    return null;
  }
}

/**
 * Triggers population of `speechSynthesis.getVoices()` on iOS Safari / Chrome so high-quality
 * Hebrew voices (Siri, Enhanced Carmit, Neural) are ready as soon as they finish loading.
 */
export function warmUpSpeechVoices(): void {
  if (!hasWebSpeechApi() || voicesWarmedUp) return;
  try {
    const synth = window.speechSynthesis;
    synth.getVoices?.();
    if (typeof synth.addEventListener === 'function') {
      const onVoicesChanged = () => {
        synth.getVoices?.();
      };
      synth.addEventListener('voiceschanged', onVoicesChanged);
    }
    voicesWarmedUp = true;
  } catch {
    // ignore
  }
}

/**
 * Call inside a direct user tap gesture (e.g. enabling voice control) so iOS Safari unlocks
 * `speechSynthesis` for subsequent hands-free commands.
 */
export function primeSpeech(): void {
  configureAudioSession('playback');
  getSharedAudioContext();
  if (!hasWebSpeechApi()) return;
  warmUpSpeechVoices();
  if (speechPrimed) return;
  try {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      speechPrimed = true;
      return;
    }
    const silent = new SpeechSynthesisUtterance(' ');
    silent.volume = 0;
    silent.rate = 2;
    silent.lang = 'he-IL';
    const v = findHebrewVoice(synth);
    if (v && (!isAppleTouchDevice() || scoreHebrewVoice(v) >= 100)) silent.voice = v;
    synth.resume?.();
    synth.speak(silent);
    speechPrimed = true;
  } catch {
    // ignore
  }
}

/**
 * Both readout paths (neural audio and Web Speech) report onStart / onEnd; these also open and close the
 * speaking gate so the microphone ignores the app's own voice (see speakingGate.ts).
 */
function withSpeakingGate(callbacks?: SpeakCallbacks): SpeakCallbacks {
  let id: number | null = null;
  return {
    ...callbacks,
    onStart: () => {
      if (id === null) id = speakingStarted();
      callbacks?.onStart?.();
    },
    onEnd: () => {
      if (id !== null) {
        speakingEnded(id);
        id = null;
      }
      callbacks?.onEnd?.();
    },
  };
}

function cachePut(key: string, val: NeuralTtsAudio): void {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, val);
  if (ttsCache.size > MAX_TTS_CACHE) {
    const oldest = ttsCache.keys().next().value;
    if (oldest !== undefined) ttsCache.delete(oldest);
  }
}

async function fetchNeuralSpeech(spokenText: string, signal?: AbortSignal, familyId?: string): Promise<NeuralTtsAudio | null> {
  const clean = spokenText.trim().slice(0, 1200);
  if (!clean) return null;
  const cached = ttsCache.get(clean);
  if (cached) return cached;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;

  try {
    const { directSynthesizeSpeech, hasPersonalGeminiKey } = await import('../ai/directGemini');
    if (hasPersonalGeminiKey()) {
      const direct = await directSynthesizeSpeech(clean, signal);
      if (direct) {
        cachePut(clean, direct);
        return direct;
      }
    }
    const { idToken, photoConfig } = await import('../images/config');
    if (!photoConfig) return null;
    const token = await idToken();
    const res = await fetch(`${photoConfig.workerUrl.replace(/\/+$/, '')}/ai/tts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(familyId ? { text: clean, familyId } : { text: clean }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as Partial<NeuralTtsAudio> | null;
    if (!json || typeof json.audio !== 'string' || !json.audio) return null;
    const out: NeuralTtsAudio = {
      audio: json.audio,
      mimeType: typeof json.mimeType === 'string' ? json.mimeType : 'audio/L16;codec=pcm;rate=24000',
      sampleRate: typeof json.sampleRate === 'number' && json.sampleRate >= 8000 ? json.sampleRate : 24000,
    };
    cachePut(clean, out);
    return out;
  } catch {
    return null;
  }
}

/** Prefetches neural Hebrew TTS audio into memory in the background for instant step playback. */
export function prefetchSpeechText(text: string, stepNumber?: number, familyId?: string): void {
  const clean = text.trim();
  if (!clean) return;
  const spoken = stepNumber ? `שלב ${stepNumber}: ${clean}` : clean;
  if (ttsCache.has(spoken) || ttsInflight.has(spoken)) return;
  if (!isAppleTouchDevice() && hasWebSpeechApi()) {
    const v = findHebrewVoice(window.speechSynthesis);
    if (v && scoreHebrewVoice(v) >= 50) return;
  }
  const ac = typeof AbortController === 'function' ? new AbortController() : undefined;
  const p = fetchNeuralSpeech(spoken, ac?.signal, familyId).finally(() => {
    ttsInflight.delete(spoken);
  });
  ttsInflight.set(spoken, p);
}

function decodePcm16(base64: string): Float32Array {
  const bin = atob(base64);
  const sampleCount = Math.floor(bin.length / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}

async function playPcmAudio(tts: NeuralTtsAudio, callbacks?: SpeakCallbacks): Promise<'played' | 'blocked' | 'unsupported'> {
  const ctx = getSharedAudioContext();
  if (!ctx || typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
    return 'unsupported';
  }
  if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
    try {
      await ctx.resume();
    } catch {
      // still suspended
    }
  }
  if (ctx.state === 'suspended') {
    return 'blocked';
  }
  const pcm = decodePcm16(tts.audio);
  if (pcm.length === 0) return 'unsupported';

  const buffer = ctx.createBuffer(1, pcm.length, tts.sampleRate || 24000);
  buffer.getChannelData(0).set(pcm);

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);

  let ended = false;
  const done = () => {
    if (ended) return;
    ended = true;
    activeAudio = null;
    try {
      source.disconnect?.();
    } catch {
      // ignore
    }
    callbacks?.onEnd?.();
  };

  activeAudio = {
    stop() {
      try {
        source.stop();
      } catch {
        // already stopped
      }
      done();
    },
  };
  source.onended = done;
  callbacks?.onStart?.();
  source.start();
  return 'played';
}

function speakViaWebSpeech(spoken: string, cleanLength: number, callbacks?: SpeakCallbacks): boolean {
  if (!hasWebSpeechApi()) return false;
  try {
    const synth = window.speechSynthesis;
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }

    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = 'he-IL';
    utterance.rate = 0.95;
    utterance.pitch = 1.0;
    utterance.volume = 1;

    const hebrewVoice = findHebrewVoice(synth);
    const voiceScore = hebrewVoice ? scoreHebrewVoice(hebrewVoice) : -1;
    // On iOS/iPadOS, explicitly assigning the compact offline Carmit object locks WebKit onto the low-tier
    // voice instead of the user's configured Siri/Enhanced voice. Only bind on Apple touch devices when high-tier.
    if (hebrewVoice && (!isAppleTouchDevice() || voiceScore >= 100)) {
      utterance.voice = hebrewVoice;
      if (hebrewVoice.lang) utterance.lang = hebrewVoice.lang;
    }

    let finished = false;
    let startedAt = 0;
    const finish = (failed = false, errorCode?: string) => {
      if (finished) return;
      finished = true;
      if (activeUtterance === utterance) {
        activeUtterance = null;
      }
      callbacks?.onEnd?.();
      if (errorCode === 'not-allowed') {
        callbacks?.onBlocked?.();
        return;
      }
      if (errorCode === 'canceled' || errorCode === 'interrupted') {
        return;
      }
      const voicesLoaded = typeof synth.getVoices === 'function' && synth.getVoices().length > 0;
      const elapsed = startedAt > 0 ? Date.now() - startedAt : 999;
      if (failed || (!hebrewVoice && voicesLoaded && cleanLength >= 4 && elapsed < 120)) {
        callbacks?.onNoHebrewVoice?.();
      }
    };

    utterance.onend = () => finish(false);
    utterance.onerror = (ev) => finish(true, (ev as { error?: string } | undefined)?.error);
    activeUtterance = utterance;
    speechPrimed = true;

    const doSpeak = () => {
      try {
        startedAt = Date.now();
        callbacks?.onStart?.();
        if (synth.paused) {
          synth.resume?.();
        }
        synth.speak(utterance);
      } catch {
        finish(true);
      }
    };

    const busy = Boolean(synth.speaking || synth.pending);
    if (busy) {
      synth.cancel();
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        doSpeak();
      }, 60);
    } else {
      doSpeak();
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Reads a step (or arbitrary Hebrew text when `stepNumber` is omitted) aloud.
 * Uses neural Gemini TTS on iPhone/iPad (or when local Hebrew voices are compact/missing) if online
 * audio playback is available, falling back seamlessly to Web Speech Synthesis.
 */
export function speakStepText(
  text: string,
  stepNumber?: number,
  userCallbacks?: SpeakCallbacks,
  options?: SpeakOptions,
): boolean {
  const clean = text.trim();
  if (!clean || !isSpeechSupported()) return false;
  const callbacks = withSpeakingGate(userCallbacks);

  configureAudioSession(options?.audioMode ?? 'playback');
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeAudio) {
    activeAudio.stop();
    activeAudio = null;
  }

  const spoken = stepNumber ? `שלב ${stepNumber}: ${clean}` : clean;
  const webSpeechOk = hasWebSpeechApi();
  const bestLocal = webSpeechOk ? findHebrewVoice(window.speechSynthesis) : null;
  const bestScore = bestLocal ? scoreHebrewVoice(bestLocal) : -1;

  const ctx = getSharedAudioContext();
  const canPlayPcm = Boolean(ctx && typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function');
  const shouldUseNeural =
    Boolean(options?.synthesizeNeural) ||
    (canPlayPcm && (isAppleTouchDevice() || bestScore < 50));

  if (!shouldUseNeural) {
    return speakViaWebSpeech(spoken, clean.length, callbacks);
  }

  // Cancel any stale Web Speech readout cleanly before starting neural playback.
  if (webSpeechOk && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  if (controller) activeAbort = controller;

  const synthFn = options?.synthesizeNeural ?? ((s: string, sig: AbortSignal) => ttsInflight.get(s) ?? fetchNeuralSpeech(s, sig, options?.familyId));
  void synthFn(spoken, controller ? controller.signal : (undefined as unknown as AbortSignal))
    .then(async (tts) => {
      if (controller?.signal.aborted) return;
      if (activeAbort === controller) activeAbort = null;
      if (tts) {
        const res = await playPcmAudio(tts, callbacks);
        if (res === 'played') return;
        if (res === 'blocked') {
          callbacks?.onBlocked?.();
          return;
        }
      }
      if (!controller?.signal.aborted) {
        speakViaWebSpeech(spoken, clean.length, callbacks);
      }
    })
    .catch(() => {
      if (controller?.signal.aborted) return;
      if (activeAbort === controller) activeAbort = null;
      speakViaWebSpeech(spoken, clean.length, callbacks);
    });

  return true;
}

/** Cancels any ongoing step readout (both Web Audio neural TTS and Web Speech) safely. */
export function stopSpeaking(): void {
  try {
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    if (activeAudio) {
      activeAudio.stop();
      activeAudio = null;
    }
    activeUtterance = null;
    if (typeof window !== 'undefined') {
      window.speechSynthesis?.cancel();
    }
    stopSpeakingGate();
  } catch {
    // speech synthesis is a nicety
  }
}

/** Resets internal state between unit tests. */
export function resetSpeechStateForTests(): void {
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  if (activeAudio) {
    activeAudio.stop();
    activeAudio = null;
  }
  ttsCache.clear();
  ttsInflight.clear();
  activeUtterance = null;
  voicesWarmedUp = false;
  speechPrimed = false;
  resetSpeakingGate();
}
