import { directTranscribeVoice, hasPersonalGeminiKey } from '../ai/directGemini';
import { getAiKeyConfig } from '../ai/keyStore';
import { isSpeakingNow } from './speakingGate';
import { matchCommand, type VoiceCommand, type VoiceControl } from './voice';

const TARGET_SAMPLE_RATE = 16_000;
const BUFFER_SIZE = 4096;
// S8: every clip this fallback records goes to Google (Gemini) for transcription, so it records only
// what is likely a command spoken toward the device. The microphone runs with echo cancellation,
// noise suppression and auto gain.
/**
 * RMS 0.03 is about -30 dBFS (it was 0.011, about -39 dBFS, which a quiet fan or a conversation
 * across the room crossed). A command spoken toward the device at arm's length is around -25 to
 * -15 dBFS (RMS 0.05 to 0.2); a conversation two or three metres away about -35 to -30.
 */
const SPEECH_RMS_THRESHOLD = 0.03;
/** And at least 3x (about +9.5 dB) above the room's own level, the quietest chunk of the last ~2 s: a steady fan raises the bar with it. */
const NOISE_MARGIN = 3;
const FLOOR_WINDOW_CHUNKS = 24;
/** No recording until this many chunks (~0.35 s at 48 kHz) of the room were heard, so the first one is not taken for the floor. */
const FLOOR_MIN_CHUNKS = 4;
/** Sound above the bar for at least this long: one clang of a pan (one chunk, ~85 ms) is not a command. */
const MIN_VOICED_MS = 160;
const SILENCE_HOLD_MS = 420;
/**
 * Commands are one or two words (about 1 s); 2.5 s leaves room for "בבקשה הפעל טיימר". Sound that
 * goes on longer without a pause is dropped, never sent (it was cut at 3.5 s and sent).
 */
const MAX_UTTERANCE_MS = 2500;
const PRE_ROLL_CHUNKS = 3;
/**
 * At most 6 clips a minute leave the device (one every 10 s on average: more than a cook gives
 * commands). Before, a noisy room could send a 3.5 s clip every 4 s or so, about 13 a minute.
 */
export const MAX_CLIPS_PER_MINUTE = 6;
const CLIP_WINDOW_MS = 60_000;

export function encodeMonoWavBase64(samples: Float32Array, inputRate: number, targetRate = TARGET_SAMPLE_RATE): string {
  const ratio = inputRate > targetRate ? inputRate / targetRate : 1;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(44 + outLength * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  const rate = Math.round(inputRate / ratio);
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + outLength * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, outLength * 2, true);

  let offset = 44;
  for (let i = 0; i < outLength; i++) {
    const srcIdx = Math.min(samples.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, samples[srcIdx] ?? 0));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** One clip to Gemini: with a personal key straight from the browser, otherwise through the Worker, naming the book (S7). */
export async function transcribeViaWorker(wavBase64: string, familyId?: string): Promise<string> {
  if (hasPersonalGeminiKey()) {
    return directTranscribeVoice(wavBase64);
  }
  const { idToken, photoConfig } = await import('../images/config');
  if (!photoConfig) return '';
  const token = await idToken();
  const cfg = getAiKeyConfig();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  const customKey = cfg.geminiKey.trim();
  const customModel = (cfg.chosenModels?.chat || cfg.modelCheck?.chosenModels.chat || '').trim();
  if (customKey) headers['X-Custom-Gemini-Key'] = customKey;
  if (customModel) headers['X-Custom-Gemini-Model'] = customModel;

  const res = await fetch(`${photoConfig.workerUrl.replace(/\/+$/, '')}/ai/voice`, {
    method: 'POST',
    headers,
    body: JSON.stringify(familyId ? { audio: wavBase64, familyId } : { audio: wavBase64 }),
  });
  if (!res.ok) return '';
  const data = (await res.json().catch(() => null)) as { transcript?: unknown } | null;
  return typeof data?.transcript === 'string' ? data.transcript.trim() : '';
}

function getAudioContextCtor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  return w.AudioContext ?? w.webkitAudioContext;
}

export function isMediaVoiceSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') &&
    Boolean(getAudioContextCtor())
  );
}

/**
 * Fallback voice controller for iPadOS / iOS Home Screen WebApps (and browsers without
 * SpeechRecognition) where `getUserMedia({ audio: true })` is granted by the user but WebKit's
 * `webkitSpeechRecognition` is unavailable or blocked with `service-not-allowed` / `not-allowed`.
 */
export function createMediaVoiceControl(
  onCommand: (command: VoiceCommand) => void,
  options: {
    onError?: (code: string) => void;
    transcribe?: (wavBase64: string) => Promise<string>;
    /** True while the app itself is talking: nothing is recorded or uploaded then. Defaults to the shared speaking gate. */
    isMuted?: () => boolean;
    /** The book being cooked from, sent with each clip (S7). */
    familyId?: string;
  } = {},
): VoiceControl {
  const isMuted = options.isMuted ?? isSpeakingNow;
  const listeners = new Set<() => void>();
  let enabled = false;
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let processorNode: ScriptProcessorNode | null = null;
  let gainNode: GainNode | null = null;
  let sessionToken = 0;

  const notify = () => {
    for (const cb of [...listeners]) {
      try {
        cb();
      } catch {
        // ignore subscriber errors
      }
    }
  };

  const cleanupAudio = () => {
    try {
      processorNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      gainNode?.disconnect();
    } catch {
      // ignore
    }
    processorNode = null;
    sourceNode = null;
    gainNode = null;
    if (audioCtx) {
      const c = audioCtx;
      audioCtx = null;
      void c.close().catch(() => {});
    }
    if (stream) {
      for (const t of stream.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      stream = null;
    }
  };

  const fail = (code: string) => {
    sessionToken++;
    cleanupAudio();
    if (enabled) {
      enabled = false;
      notify();
    }
    options.onError?.(code);
  };

  async function startSession(token: number) {
    const Ctx = getAudioContextCtor();
    if (!Ctx || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      fail('unsupported');
      return;
    }
    let mediaStream: MediaStream;
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch {
      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        const name = (err as { name?: string })?.name ?? '';
        fail(name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError' ? 'not-allowed' : 'audio-capture');
        return;
      }
    }

    if (token !== sessionToken || !enabled) {
      for (const t of mediaStream.getTracks()) t.stop();
      return;
    }

    try {
      const ctx = new Ctx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const src = ctx.createMediaStreamSource(mediaStream);
      const proc = ctx.createScriptProcessor(BUFFER_SIZE, 1, 1);
      const silent = ctx.createGain();
      silent.gain.value = 0;

      stream = mediaStream;
      audioCtx = ctx;
      sourceNode = src;
      processorNode = proc;
      gainNode = silent;

      const preRoll: Float32Array[] = [];
      let activeChunks: Float32Array[] = [];
      let speaking = false;
      let speechStartMs = 0;
      let lastVoiceMs = 0;
      let voicedChunks = 0;
      /** Summed RMS of the loud chunks, and of the chunks since the last loud one (the pause after the command). */
      let voicedRmsSum = 0;
      let pauseRmsSum = 0;
      let pauseChunks = 0;
      let inFlight = false;
      const resetUtterance = () => {
        activeChunks = [];
        speaking = false;
        voicedChunks = 0;
        voicedRmsSum = 0;
        pauseRmsSum = 0;
        pauseChunks = 0;
      };
      /** RMS of the last chunks heard (speech included: a command is shorter than the window, so its minimum is the room). */
      const recentRms: number[] = [];
      /** When the clips of the last minute were sent. */
      const sentAt: number[] = [];

      const flushUtterance = (sampleRate: number) => {
        const chunks = activeChunks;
        const voicedMs = ((voicedChunks * BUFFER_SIZE) / sampleRate) * 1000;
        const voicedLevel = voicedChunks > 0 ? voicedRmsSum / voicedChunks : 0;
        const pauseLevel = pauseChunks > 0 ? pauseRmsSum / pauseChunks : 0;
        resetUtterance();
        if (voicedMs < MIN_VOICED_MS || inFlight) return;
        // A command ends in a pause: the level falls by the noise margin. When it did not (a fan or a
        // blender switched on, and the floor caught up with it), this was no command.
        if (pauseLevel * NOISE_MARGIN > voicedLevel) return;
        const now = Date.now();
        while (sentAt.length > 0 && now - (sentAt[0] ?? 0) >= CLIP_WINDOW_MS) sentAt.shift();
        if (sentAt.length >= MAX_CLIPS_PER_MINUTE) return; // this minute's clips are used: nothing leaves the device
        sentAt.push(now);

        const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Float32Array(totalSamples);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        const wavBase64 = encodeMonoWavBase64(merged, sampleRate);
        inFlight = true;
        const doTranscribe = options.transcribe ?? ((wav: string) => transcribeViaWorker(wav, options.familyId));
        void doTranscribe(wavBase64)
          .then((transcript) => {
            if (token !== sessionToken || !enabled || !transcript || isMuted()) return;
            const cmd = matchCommand(transcript);
            if (cmd) {
              try {
                onCommand(cmd);
              } catch {
                // ignore handler error
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            inFlight = false;
          });
      };

      proc.onaudioprocess = (ev) => {
        if (token !== sessionToken || !enabled) return;
        if (isMuted()) {
          // The app is talking: drop what was heard (also an utterance in progress), record and upload nothing.
          preRoll.length = 0;
          resetUtterance();
          return;
        }
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);

        let sumSq = 0;
        for (let i = 0; i < copy.length; i++) {
          const v = copy[i] ?? 0;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / copy.length);
        const now = Date.now();
        const warmedUp = recentRms.length >= FLOOR_MIN_CHUNKS;
        const floor = warmedUp ? Math.min(...recentRms) : 0;
        const loud = warmedUp && rms >= Math.max(SPEECH_RMS_THRESHOLD, floor * NOISE_MARGIN);
        recentRms.push(rms);
        if (recentRms.length > FLOOR_WINDOW_CHUNKS) recentRms.shift();

        if (!speaking) {
          preRoll.push(copy);
          if (preRoll.length > PRE_ROLL_CHUNKS) preRoll.shift();
          if (loud) {
            speaking = true;
            speechStartMs = now;
            lastVoiceMs = now;
            voicedChunks = 1;
            voicedRmsSum = rms;
            activeChunks = [...preRoll];
            preRoll.length = 0;
          }
        } else {
          activeChunks.push(copy);
          if (loud) {
            lastVoiceMs = now;
            voicedChunks += 1;
            voicedRmsSum += rms;
            pauseRmsSum = 0;
            pauseChunks = 0;
          } else {
            pauseRmsSum += rms;
            pauseChunks += 1;
          }
          if (now - lastVoiceMs >= SILENCE_HOLD_MS) {
            flushUtterance(ctx.sampleRate);
          } else if (now - speechStartMs >= MAX_UTTERANCE_MS) {
            // Sound that never pauses for 2.5 s (a blender, music, a conversation) is not a command: it is dropped, not sent.
            resetUtterance();
          }
        }
      };

      src.connect(proc);
      proc.connect(silent);
      silent.connect(ctx.destination);
    } catch {
      fail('audio-capture');
    }
  }

  return {
    get supported() {
      return isMediaVoiceSupported();
    },
    get listening() {
      return enabled;
    },
    start() {
      if (enabled) return;
      enabled = true;
      const token = ++sessionToken;
      notify();
      void startSession(token);
    },
    stop() {
      sessionToken++;
      const wasEnabled = enabled;
      enabled = false;
      cleanupAudio();
      if (wasEnabled) notify();
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
