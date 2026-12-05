/**
 * Hands-free "next / previous step" while cooking with floury hands.
 * Off by default: the caller decides when to `start()` (it asks for the mic).
 */

import { isSpeakingNow } from './speakingGate';

export type VoiceCommand = 'next' | 'prev' | 'finish' | 'read' | 'ingredients' | 'check' | 'uncheck' | 'timer-start' | 'timer-stop' | 'timer-pause';

const NEXT_WORDS = new Set([
  'הבא', 'הבאה', 'קדימה', 'הלאה', 'והבא', 'להבא', 'תעבור', 'המשך', 'המשיכי', 'תמשיך', 'תמשיכי', 'להמשיך', 'next',
]);
const PREV_WORDS = new Set([
  'הקודם', 'הקודמת', 'אחורה', 'לאחור', 'חזרה', 'חזור', 'חזרי', 'תחזור', 'תחזרי', 'והקודם', 'לקודם', 'back', 'previous',
]);
const FINISH_WORDS = new Set([
  'סיום', 'סיים', 'סיימתי', 'סימתי', 'סיימנו', 'לסיים', 'יציאה', 'צא', 'צאי', 'תסיים', 'תסיימי', 'עצור', 'finish', 'stop',
]);
const READ_WORDS = new Set([
  'תקריא', 'תקריאי', 'הקרא', 'הקריאי', 'הקראה', 'הקריא', 'תקרא', 'תקראי', 'לקרוא', 'להקריא', 'להקרא', 'אקרא', 'קריאה', 'קרא', 'קראי', 'הקרע', 'read',
]);
const INGREDIENTS_WORDS = new Set(['מרכיבים', 'רכיבים', 'המרכיבים', 'הרכיבים', 'מצרכים', 'המצרכים', 'רכיב', 'מרכיב', 'ingredients']);
const CHECK_WORDS = new Set(['סמן', 'סמני', 'תסמן', 'תסמני', 'סמנו', 'סימון', 'check', 'mark']);
const UNCHECK_NOUNS = new Set(['סימון', 'הסימון', 'סימנים', 'הסימנים']);
const UNCHECK_VERBS = new Set(['בטל', 'בטלי', 'תבטל', 'תבטלי', 'ביטול', 'הסר', 'הסירי', 'תסיר', 'נקה', 'נקי', 'תנקה', 'מחק', 'מחקי', 'תמחק', 'הורד', 'הורידי']);
const BARE_UNCHECK_WORDS = new Set(['uncheck']);

// Timer commands are two words: a verb and the timer ("עצור טיימר"). The two-word form is checked
// before the single words, so "עצור טיימר" cancels the timer and does not end the cooking, while a
// bare "עצור" still finishes. A bare "טיימר" starts (or resumes) the step's timer.
const TIMER_WORDS = new Set(['טיימר', 'timer']);
/** "הטיימר" shows up in ordinary sentences ("הטיימר הסתיים"): it counts only right after a verb. */
const TIMER_WORD_WITH_ARTICLE = 'הטיימר';
const TIMER_START_VERBS = new Set(['הפעל', 'הפעילי', 'תפעיל', 'התחל', 'התחילי', 'תתחיל', 'המשך', 'המשיכי', 'תמשיך', 'start', 'begin', 'resume', 'continue']);
const TIMER_STOP_VERBS = new Set(['עצור', 'עצרי', 'תעצור', 'בטל', 'בטלי', 'תבטל', 'אפס', 'אפסי', 'תאפס', 'stop', 'cancel', 'reset']);
const TIMER_PAUSE_VERBS = new Set(['השהה', 'השהי', 'תשהה', 'pause']);
/** "עצור את הטיימר": this word between the verb and the timer is skipped. */
const OBJECT_MARKER = 'את';

/** The verb right before the timer word at `timerAt` ("עצור את הטיימר" -> the word "עצור"), or ''. */
function verbBefore(words: readonly string[], timerAt: number): string {
  let i = timerAt - 1;
  if (words[i] === OBJECT_MARKER) i--;
  return words[i] ?? '';
}

function timerCommandAt(words: readonly string[], i: number): VoiceCommand | null {
  const w = words[i] ?? '';
  const withArticle = w === TIMER_WORD_WITH_ARTICLE;
  if (!withArticle && !TIMER_WORDS.has(w)) return null;
  const verb = verbBefore(words, i);
  if (TIMER_STOP_VERBS.has(verb)) return 'timer-stop';
  if (TIMER_PAUSE_VERBS.has(verb)) return 'timer-pause';
  if (TIMER_START_VERBS.has(verb)) return 'timer-start';
  return withArticle ? null : 'timer-start';
}

function uncheckCommandAt(words: readonly string[], i: number): boolean {
  const w = words[i] ?? '';
  if (BARE_UNCHECK_WORDS.has(w)) return true;
  if (!UNCHECK_NOUNS.has(w)) return false;
  return UNCHECK_VERBS.has(verbBefore(words, i));
}

/**
 * "עצור", "סיום", "חזרה" and the like are everyday words, and the microphone listens all the time in a
 * kitchen full of talk. A finish or previous word counts only in a short utterance (at most this many words).
 */
const MAX_BARE_WORDS = 2;

/** True when the whole utterance is short enough for a bare finish / previous word to count. */
function isShortUtterance(words: readonly string[]): boolean {
  let n = 0;
  for (const w of words) if (w.length > 0) n++;
  return n <= MAX_BARE_WORDS;
}

function commandAt(words: readonly string[], i: number, short: boolean): { command: VoiceCommand; consumed: number } | null {
  const timer = timerCommandAt(words, i);
  if (timer) {
    const hasMarker = words[i - 1] === OBJECT_MARKER;
    const hasVerb = timer !== 'timer-start' || TIMER_START_VERBS.has(verbBefore(words, i));
    return { command: timer, consumed: hasVerb ? (hasMarker ? 3 : 2) : 1 };
  }
  if (uncheckCommandAt(words, i)) {
    const hasVerb = !BARE_UNCHECK_WORDS.has(words[i] ?? '');
    const hasMarker = hasVerb && words[i - 1] === OBJECT_MARKER;
    return { command: 'uncheck', consumed: hasVerb ? (hasMarker ? 3 : 2) : 1 };
  }
  const w = words[i] ?? '';
  if (NEXT_WORDS.has(w)) return { command: 'next', consumed: 1 };
  if (short && PREV_WORDS.has(w)) return { command: 'prev', consumed: 1 };
  if (short && FINISH_WORDS.has(w)) return { command: 'finish', consumed: 1 };
  if (READ_WORDS.has(w)) return { command: 'read', consumed: 1 };
  if (INGREDIENTS_WORDS.has(w)) return { command: 'ingredients', consumed: 1 };
  if (CHECK_WORDS.has(w)) return { command: 'check', consumed: 1 };
  return null;
}

// Hebrew points (niqqud, cantillation) are dropped before matching.
const POINTS = /[֑-ׇֽֿׁׂׅׄ]/g;

/**
 * Interim (not yet final) results are acted on only for these: they are unambiguous and harmless to
 * repeat. Everything else ("עצור" finishes, but "עצור טיימר" stops the timer) waits for the final result.
 */
const INTERIM_COMMANDS: ReadonlySet<VoiceCommand> = new Set<VoiceCommand>(['next', 'prev', 'read']);
/** Words that open a longer command: "המשך" alone moves on, "המשך טיימר" resumes the timer. */
const COMMAND_LEADS = new Set<string>([
  ...TIMER_START_VERBS,
  ...TIMER_STOP_VERBS,
  ...TIMER_PAUSE_VERBS,
  ...UNCHECK_VERBS,
  OBJECT_MARKER,
]);
/** How long an interim command that could grow into a longer one waits before it counts. */
const INTERIM_HOLD_MS = 600;

function wordsOf(transcript: string): string[] {
  return transcript.replace(POINTS, '').toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length > 0);
}

/** True when the last spoken word could be the first word of a longer command (so more words may follow). */
function endsWithCommandLead(transcript: string): boolean {
  return COMMAND_LEADS.has(wordsOf(transcript).at(-1) ?? '');
}

/** Counts command occurrences in a transcript and returns the last command found. */
export function countCommands(transcript: string): { count: number; last: VoiceCommand | null } {
  if (typeof transcript !== 'string' || transcript.length === 0) return { count: 0, last: null };
  const words = transcript.replace(POINTS, '').toLowerCase().split(/[^\p{L}]+/u);
  const short = isShortUtterance(words);
  let count = 0;
  let last: VoiceCommand | null = null;
  for (let i = words.length - 1; i >= 0; ) {
    const hit = commandAt(words, i, short);
    if (hit) {
      count++;
      if (last === null) last = hit.command;
      i -= hit.consumed;
    } else {
      i--;
    }
  }
  return { count, last };
}

/** The last command word in the transcript wins ("הבא הקודם" -> prev). */
export function matchCommand(transcript: string): VoiceCommand | null {
  if (typeof transcript !== 'string' || transcript.length === 0) return null;
  const words = transcript.replace(POINTS, '').toLowerCase().split(/[^\p{L}]+/u);
  const short = isShortUtterance(words);
  for (let i = words.length - 1; i >= 0; i--) {
    const hit = commandAt(words, i, short);
    if (hit) return hit.command;
  }
  return null;
}

// --- Speech recognition (feature-detected; typed locally because lib.dom lacks it) ---

interface RecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: { transcript: string } | undefined;
}

interface RecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<RecognitionResultLike>;
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort?(): void;
}

type RecognitionCtor = new () => RecognitionLike;

export interface VoiceControlOptions {
  /** Override the detected constructor (tests). */
  Recognition?: RecognitionCtor;
  /** Called when listening was turned off by an error ('not-allowed', 'audio-capture', 'unstable'...). */
  onError?: (code: string) => void;
  /** True while the app itself is talking (text-to-speech): what the microphone hears then is ignored. Defaults to the shared speaking gate. */
  isMuted?: () => boolean;
}

export interface VoiceControl {
  readonly supported: boolean;
  /** True from start() until stop() or a fatal error (also during a brief automatic restart). */
  readonly listening: boolean;
  start(): void;
  stop(): void;
  subscribe(cb: () => void): () => void;
}

/**
 * Explicitly prompts the browser/OS (desktop, Android, iPhone, iPad) for microphone permission
 * using `navigator.mediaDevices.getUserMedia({ audio: true })`, then immediately stops the
 * temporary audio tracks so the hardware microphone is free for `SpeechRecognition`.
 */
export async function requestMicrophonePermission(): Promise<'granted' | 'denied' | 'unavailable'> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return 'unavailable';
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
    // Give iOS/iPadOS CoreAudio (`mediaserverd`) a brief moment to release the input session
    // before `webkitSpeechRecognition` or Web Audio opens the microphone.
    await new Promise((r) => setTimeout(r, 150));
    return 'granted';
  } catch (err) {
    const name = (err as { name?: string })?.name ?? '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'denied';
    }
    return 'unavailable';
  }
}

export function voiceErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
    case 'denied':
      return 'הדפדפן חסם את הגישה למיקרופון. יש לאשר שימוש במיקרופון בהגדרות האתר בדפדפן (באייפד ובאייפון: הגדרות המכשיר ← Safari ← מיקרופון ← אפשר; אפליקציות שמורות במסך הבית מנוהלות תחת הגדרות Safari ולא תחת פרטיות ← מיקרופון) ולנסות שוב.';
    case 'audio-capture':
      return 'לא זוהה מיקרופון פעיל במכשיר. בדקו שהמיקרופון מחובר ולא בשימוש של אפליקציה אחרת.';
    case 'language-not-supported':
      return 'זיהוי דיבור בעברית אינו נתמך בדפדפן זה.';
    case 'unsupported':
      return 'הדפדפן הזה לא תומך בשליטה קולית. מומלץ להשתמש ב-Chrome, ב-Edge או ב-Safari עדכני.';
    case 'unstable':
    default:
      return 'זיהוי הקול הופסק. ודאו שיש חיבור לאינטרנט והרשאת מיקרופון ונסו שוב.';
  }
}

const FATAL_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
const RESTART_DELAY_MS = 300;
/** A session that ends sooner than this counts as the engine failing, not a silence timeout. */
const QUICK_DEATH_MS = 1000;
const MAX_QUICK_DEATHS = 5;

function detectConstructor(): RecognitionCtor | undefined {
  const sources: unknown[] = [globalThis];
  if (typeof window !== 'undefined') sources.push(window);
  for (const src of sources) {
    const s = src as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
    const ctor = s.SpeechRecognition ?? s.webkitSpeechRecognition;
    if (typeof ctor === 'function') return ctor;
  }
  return undefined;
}

export function createVoiceControl(onCommand: (command: VoiceCommand) => void, options: VoiceControlOptions = {}): VoiceControl {
  const Ctor = options.Recognition ?? detectConstructor();
  const isMuted = options.isMuted ?? isSpeakingNow;
  const listeners = new Set<() => void>();
  let enabled = false;
  let rec: RecognitionLike | null = null;
  let startedAt = 0;
  let quickDeaths = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;

  const notify = () => {
    for (const cb of [...listeners]) {
      try {
        cb();
      } catch {
        // a broken subscriber must not break recognition
      }
    }
  };

  const setEnabled = (value: boolean) => {
    if (enabled === value) return;
    enabled = value;
    notify();
  };

  const fail = (code: string) => {
    setEnabled(false);
    try {
      options.onError?.(code);
    } catch {
      // ignore
    }
  };

  const detach = (r: RecognitionLike) => {
    r.onresult = null;
    r.onend = null;
    r.onerror = null;
  };

  const killCurrent = () => {
    const r = rec;
    rec = null;
    clearHolds();
    if (!r) return;
    detach(r);
    try {
      r.stop();
    } catch {
      try {
        r.abort?.();
      } catch {
        // already stopped
      }
    }
  };

  const matchResultCommand = (result: RecognitionResultLike): { cmd: VoiceCommand; count: number; text: string } | null => {
    const alts = Math.max(1, Number(result.length) || 0);
    for (let j = 0; j < alts; j++) {
      const text = result[j]?.transcript ?? '';
      const { count, last } = countCommands(text);
      if (last) return { cmd: last, count, text };
    }
    return null;
  };

  /** Pending "המשך"-style interim commands, by result index: they fire after INTERIM_HOLD_MS unless the text grows or finalizes. */
  const holds = new Map<number, ReturnType<typeof setTimeout>>();
  const clearHold = (index: number) => {
    const t = holds.get(index);
    if (t === undefined) return;
    clearTimeout(t);
    holds.delete(index);
  };
  const clearHolds = () => {
    for (const t of holds.values()) clearTimeout(t);
    holds.clear();
  };

  const begin = (): boolean => {
    if (!Ctor) return false;
    try {
      const r = new Ctor();
      r.lang = 'he-IL';
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 5;
      const handledInterim = new Map<number, { count: number; lastCmd: VoiceCommand }>();
      /** Results first heard while the app was talking: their words are the app's own, even if the engine finalizes them later. */
      const tainted = new Set<number>();
      clearHolds();
      r.onresult = (e) => {
        const from = typeof e.resultIndex === 'number' ? e.resultIndex : 0;
        const muted = isMuted();
        for (let i = from; i < e.results.length; i++) {
          const result = e.results[i];
          if (!result) continue;
          if (muted) {
            clearHold(i);
            handledInterim.delete(i);
            if (result.isFinal === false) tainted.add(i);
            else tainted.delete(i);
            continue;
          }
          if (tainted.has(i)) {
            clearHold(i);
            if (result.isFinal !== false) tainted.delete(i);
            continue;
          }
          const hit = matchResultCommand(result);
          if (result.isFinal === false) {
            // New words arrived: a pending hold was for the older, shorter text.
            clearHold(i);
            // Only the navigation commands act before the sentence is final.
            if (!hit || !INTERIM_COMMANDS.has(hit.cmd)) continue;
            const prev = handledInterim.get(i);
            if (prev && hit.count <= prev.count) continue;
            const fire = () => {
              handledInterim.set(i, { count: hit.count, lastCmd: hit.cmd });
              try {
                onCommand(hit.cmd);
              } catch {
                // the UI handler failing must not stop listening
              }
            };
            if (endsWithCommandLead(hit.text)) {
              // "המשך" may become "המשך טיימר": wait a moment, and let the next words (or the final) decide.
              holds.set(
                i,
                setTimeout(() => {
                  holds.delete(i);
                  if (rec !== r || !enabled || isMuted()) return;
                  fire();
                }, INTERIM_HOLD_MS),
              );
            } else {
              fire();
            }
            continue;
          }
          clearHold(i);
          const already = handledInterim.get(i);
          handledInterim.delete(i);
          if (!hit) continue;
          if (already && already.count === hit.count && already.lastCmd === hit.cmd) continue;
          try {
            onCommand(hit.cmd);
          } catch {
            // the UI handler failing must not stop listening
          }
        }
      };
      r.onerror = (e) => {
        const code = e?.error ?? 'unknown';
        if (FATAL_ERRORS.has(code)) fail(code);
      };
      r.onend = () => {
        if (rec !== r) return;
        rec = null;
        if (!enabled) return;
        quickDeaths = Date.now() - startedAt < QUICK_DEATH_MS ? quickDeaths + 1 : 0;
        if (quickDeaths >= MAX_QUICK_DEATHS) {
          fail('unstable');
          return;
        }
        scheduleRestart();
      };
      rec = r;
      startedAt = Date.now();
      r.start();
      return true;
    } catch {
      killCurrent();
      return false;
    }
  };

  function scheduleRestart() {
    if (restartTimer !== null) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!enabled || rec) return;
      if (!begin()) {
        quickDeaths++;
        if (quickDeaths >= MAX_QUICK_DEATHS) fail('unstable');
        else scheduleRestart();
      }
    }, RESTART_DELAY_MS);
  }

  return {
    supported: Ctor !== undefined,

    get listening() {
      return enabled;
    },

    start() {
      if (!Ctor || enabled) return;
      quickDeaths = 0;
      setEnabled(true);
      if (!begin()) setEnabled(false);
    },

    stop() {
      if (restartTimer !== null) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      const wasEnabled = enabled;
      enabled = false;
      killCurrent();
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
