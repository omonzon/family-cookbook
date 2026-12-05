import type { User } from 'firebase/auth';
import { ChevronLeft, ChevronRight, CookingPot, Maximize, MessageCircleQuestion, Mic, MicOff, Minus, Pause, Play, Plus, Timer as TimerIcon, Volume2, VolumeX, X } from 'lucide-react';
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import { useOnline } from '../pwa/online';
import { lazyWithReload } from '../pwa/lazyWithReload';
import { dataErrorMessage } from '../auth/errors';
import { useBareChrome } from '../components/bareChrome';
import { useSuppressBottomNav } from '../components/suppressBottomNav';
import { Button, Notice } from '../components/ui';
import { isCountUnitKey, niceQty } from '../calc';
import { addMadeIt } from '../community/api';
import { todayIso } from '../community/model';
import { formatTimerStartAnnouncement, isRinging, notifyTimerDone, playFeedback, primeAudio, requestTimerNotificationPermission, ring, setMicListening, stopAlarm, subscribeRinging } from '../cook/alarm';
import { configureAudioSession, isAppleTouchDevice, isSpeechSupported, prefetchSpeechText, primeSpeech, speakStepText, stopSpeaking, warmUpSpeechVoices } from '../cook/speech';
import { readReadoutPref, writeReadoutPref } from '../cook/readoutPref';
import { matchStepIngredients } from '../cook/stepIngredients';
import { startsOnIgnored, swipeStep } from '../cook/swipe';
import { parseDurations } from '../cook/parseDurations';
import { createTimerStore, formatRemaining, type Timer } from '../cook/timers';
import { useNow, useTimers } from '../cook/useTimers';
import { finishDecision } from '../cook/finish';
import { createMediaVoiceControl } from '../cook/mediaVoice';
import { applyTimerCommand, startStepTimer, TIMER_BUSY_NOTE, timerBlocksStart, type TimerOutcome } from '../cook/timerRules';
import { createVoiceControl, requestMicrophonePermission, voiceErrorMessage, type VoiceCommand, type VoiceControl } from '../cook/voice';
import { createWakeLock, type WakeLockResult } from '../cook/wakeLock';
import type { Recipe } from '../model/recipe';
import { labelOf, type OptionLists } from '../options/hooks';

// "שאל על המתכון" (lazy: the sheet brings the advisor's schema).
const AskRecipeSheet = lazyWithReload(() => import('../advisor/AskRecipeSheet'));

// Cook mode (PLAN.md §4 item 6): one step at a time in large type, the screen kept awake,
// timers found in the step text (several at once, kept across reloads), ingredients to tick
// off, and optional voice "הבא"/"הקודם".

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
const timerStore = createTimerStore(safeStorage());
/** Event handlers read the clock through this (timers store absolute end times). */
const clock = () => Date.now();

const COOK_PROGRESS_PREFIX = 'cookbook.cookProgress:';
const COOK_PROGRESS_TTL_MS = 12 * 60 * 60 * 1000;

function readCookProgress(recipeId: string, stepCount: number): { index: number; checked: Set<string> } {
  try {
    const raw = sessionStorage.getItem(`${COOK_PROGRESS_PREFIX}${recipeId}`) ?? localStorage.getItem(`${COOK_PROGRESS_PREFIX}${recipeId}`);
    if (!raw) return { index: 0, checked: new Set() };
    const parsed = JSON.parse(raw) as { index?: unknown; checked?: unknown; updatedAt?: unknown };
    if (typeof parsed.updatedAt !== 'number' || Date.now() - parsed.updatedAt > COOK_PROGRESS_TTL_MS) {
      sessionStorage.removeItem(`${COOK_PROGRESS_PREFIX}${recipeId}`);
      localStorage.removeItem(`${COOK_PROGRESS_PREFIX}${recipeId}`);
      return { index: 0, checked: new Set() };
    }
    const maxIdx = Math.max(0, stepCount - 1);
    const idx = typeof parsed.index === 'number' && Number.isInteger(parsed.index) ? Math.min(maxIdx, Math.max(0, parsed.index)) : 0;
    const chk = Array.isArray(parsed.checked) ? new Set(parsed.checked.filter((x): x is string => typeof x === 'string')) : new Set<string>();
    return { index: idx, checked: chk };
  } catch {
    return { index: 0, checked: new Set() };
  }
}

function writeCookProgress(recipeId: string, index: number, checked: ReadonlySet<string>): void {
  try {
    const payload = JSON.stringify({ index, checked: [...checked], updatedAt: Date.now() });
    sessionStorage.setItem(`${COOK_PROGRESS_PREFIX}${recipeId}`, payload);
    localStorage.setItem(`${COOK_PROGRESS_PREFIX}${recipeId}`, payload);
  } catch {
    // ignore storage errors
  }
}

function clearCookProgress(recipeId: string): void {
  try {
    sessionStorage.removeItem(`${COOK_PROGRESS_PREFIX}${recipeId}`);
    localStorage.removeItem(`${COOK_PROGRESS_PREFIX}${recipeId}`);
  } catch {
    // ignore storage errors
  }
}

function leaveToRecipe(recipeId: string): void {
  window.location.hash = `#/recipe/${recipeId}`;
}

function TimerRow({ t, now }: { t: Timer; now: number }) {
  const done = t.state === 'done';
  return (
    // Two rows: the name (any length, it wraps) on a full-width row of its own, and under it the clock and the buttons.
    <li className={`flex min-w-0 flex-col gap-2 rounded-xl border px-3 py-2 ${done ? 'border-danger bg-danger-soft' : 'border-line bg-surface'}`} data-testid="timer" data-timer>
      <div className="flex min-w-0 items-start gap-2">
        <TimerIcon aria-hidden="true" className="mt-1 size-5 shrink-0" />
        <span className="min-w-0 flex-1 break-words" data-testid="timer-label">
          <bdi>{t.label}</bdi>
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="me-auto font-display text-2xl font-bold tabular-nums" dir="ltr" data-testid="timer-clock" aria-label={done ? 'הסתיים' : `נשארו ${formatRemaining(t.remainingMs)}`}>
          {done ? '0:00' : formatRemaining(t.remainingMs)}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="timer-actions">
          {!done && t.state === 'running' && (
            <Button aria-label={`השהיה: ${t.label}`} onClick={() => timerStore.pause(t.id, now)}>
              <Pause aria-hidden="true" className="size-5" />
            </Button>
          )}
          {!done && t.state === 'paused' && (
            <Button aria-label={`המשך: ${t.label}`} onClick={() => timerStore.resume(t.id, clock())}>
              <Play aria-hidden="true" className="size-5" />
            </Button>
          )}
          <Button aria-label={`עוד דקה: ${t.label}`} onClick={() => timerStore.add(t.id, 60, clock())}>
            <Plus aria-hidden="true" className="size-5" />
            דקה
          </Button>
          <Button aria-label={`סגירה: ${t.label}`} onClick={() => timerStore.cancel(t.id)}>
            <X aria-hidden="true" className="size-5" />
          </Button>
        </div>
      </div>
    </li>
  );
}

export function CookModePage({
  recipe,
  options,
  servings: startServings,
  madeIt,
  familyId,
  canAsk = false,
}: {
  recipe: Recipe;
  options: OptionLists;
  /** The book being cooked from: the readout and the voice fallback name it to the Worker (S7). */
  familyId?: string;
  /** The servings chosen on the recipe page (`?s=`, 1 to 200); the recipe's own when absent. */
  servings?: number;
  /** Present when "הכנתי את זה" is available to this person (a member, the recipe not in the trash). */
  madeIt?: { user: User; familyId: string; myName: string };
  /** "שאל על המתכון": the AI is configured here (the advisor's condition) and the recipe is not in the trash. */
  canAsk?: boolean;
}) {
  // Cook mode owns the bottom edge with its thumb bar: the toasts (z-40) stand above it, measured through `data-save-bar`.
  const steps = recipe.steps;
  useSuppressBottomNav(steps.length > 0); // no steps, no thumb bar: nothing for the toasts to stand above
  useBareChrome(); // the app's header, footer and padding step aside only while this page is on the screen
  const [initialProgress] = useState(() => readCookProgress(recipe.id, steps.length));
  const [index, setIndex] = useState(initialProgress.index);
  const [madeDone, setMadeDone] = useState(false);
  const [madeError, setMadeError] = useState<string | null>(null);
  const swipe = useRef<{ x: number; y: number; at: number } | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(initialProgress.checked);
  useEffect(() => {
    writeCookProgress(recipe.id, index, checked);
  }, [recipe.id, index, checked]);
  const [wake, setWake] = useState<WakeLockResult | 'pending'>('pending');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceRequesting, setVoiceRequesting] = useState(false);
  const baseServings = recipe.servings !== null && recipe.servings > 0 ? recipe.servings : null;
  const [servings, setServings] = useState<number>(baseServings !== null && startServings !== undefined && startServings >= 1 && startServings <= 200 ? startServings : (baseServings ?? 1));
  const factor = baseServings !== null ? servings / baseServings : 1;
  const now = useNow(1000);
  const timers = useTimers(timerStore, now).filter((t) => t.recipeId === recipe.id);
  const rung = useRef(new Set<string>());
  const root = useRef<HTMLDivElement>(null);
  const step = steps[index];
  const last = steps.length - 1;

  const go = (d: 1 | -1) => setIndex((i) => Math.min(last, Math.max(0, i + d)));

  // Keep the screen on while cooking; release when leaving cook mode.
  useEffect(() => {
    const lock = createWakeLock();
    let alive = true;
    void lock.request().then((r) => alive && setWake(r));
    return () => {
      alive = false;
      lock.release();
    };
  }, []);

  // "שאל על המתכון": while the sheet is open the steps stay where they are.
  const [askOpen, setAskOpen] = useState(false);
  const online = useOnline();

  // Arrows: in RTL the left arrow moves forward.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (askOpen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageDown') go(1);
      if (e.key === 'ArrowRight' || e.key === 'PageUp') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Ensure iOS Safari populates its SpeechSynthesisVoice list (Siri / Enhanced / Carmit) early
  // and configure the audio session for playback by default on entry to cook mode.
  const [speechSupported] = useState(() => isSpeechSupported());
  // C5: on until the person turns it off; the choice is remembered on this device (readoutPref.ts).
  const [autoRead, setAutoReadState] = useState<boolean>(() => isSpeechSupported() && readReadoutPref());
  const setAutoRead = (on: boolean) => {
    setAutoReadState(on);
    writeReadoutPref(on);
  };
  const [audioSessionBypassed] = useState<boolean>(() => configureAudioSession('playback'));
  const [speechBlocked, setSpeechBlocked] = useState(false);
  const [silentNoticeDismissed, setSilentNoticeDismissed] = useState(false);
  // The ring/silent switch mutes web audio only on Apple devices: elsewhere there is nothing to turn off.
  const [appleDevice] = useState(() => isAppleTouchDevice());

  useEffect(() => {
    warmUpSpeechVoices();
    configureAudioSession('playback');
    return () => {
      stopSpeaking();
      // Leaving cook mode: the page no longer holds the session (the microphone goes off with it).
      setMicListening(false);
      configureAudioSession('auto');
    };
  }, []);
  const ringing = useSyncExternalStore(subscribeRinging, isRinging, () => false);

  // Voice control: off by default; clicking actively prompts for microphone permission across desktop, phone & iPad.
  // "סיום" / "סיימתי" leaves cook mode (the microphone goes off with the page); when ticked ingredients or running timers
  // would be left behind on earlier steps, the first one asks. `finishState` holds what the callback needs, as of the last render.
  const [confirmFinish, setConfirmFinish] = useState(false);
  const finishState = useRef({ checkedCount: 0, runningTimers: 0, confirmPending: false, isLastStep: false, recipeId: recipe.id });
  useEffect(() => {
    finishState.current = {
      checkedCount: checked.size,
      runningTimers: timers.filter((t) => t.state !== 'done').length,
      confirmPending: confirmFinish,
      isLastStep: index >= last,
      recipeId: recipe.id,
    };
  });
  // The recognizer is created once; it reaches the newest handler (which sees this render's step) through this ref.
  const voiceHandler = useRef<(c: VoiceCommand) => void>(() => undefined);
  const micGrantedRef = useRef(false);
  const [timerNote, setTimerNote] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/refs -- the callback runs later, from speech events, never during render
  const [mediaVoice] = useState<VoiceControl>(() =>
    createMediaVoiceControl((c) => voiceHandler.current(c), {
      onError: (code) => setVoiceError(voiceErrorMessage(code)),
      ...(familyId ? { familyId } : {}),
    }),
  );
  const stepRef = useRef<HTMLElement>(null);
  const ingredientsRef = useRef<HTMLDetailsElement>(null);
  // eslint-disable-next-line react-hooks/refs -- the callback runs later, from speech events, never during render
  const [voice] = useState<VoiceControl>(() =>
    createVoiceControl((c) => voiceHandler.current(c), {
      onError: (code) => {
        // On iPadOS Home Screen WebClips (e.g. iPad 1st-gen 12.9"), webkitSpeechRecognition rejects
        // with service-not-allowed even when Web Audio getUserMedia works: fall back to mediaVoice once.
        if (code === 'service-not-allowed' && mediaVoice.supported) {
          void requestMicrophonePermission().then((perm) => {
            if (perm === 'granted') {
              micGrantedRef.current = true;
              mediaVoice.start();
            } else {
              setVoiceError(voiceErrorMessage(code));
            }
          });
          return;
        }
        setVoiceError(voiceErrorMessage(code));
      },
    }),
  );
  const speechListening = useSyncExternalStore(voice.subscribe, () => voice.listening, () => false);
  const mediaListening = useSyncExternalStore(mediaVoice.subscribe, () => mediaVoice.listening, () => false);
  const listening = speechListening || mediaListening;
  // While the microphone listens the audio session stays play-and-record: 'playback' can end recognition on iOS.
  // (Declared here, before the effects below, so a render that turns the microphone off ends in 'playback'.)
  useEffect(() => {
    setMicListening(listening);
    configureAudioSession(listening ? 'play-and-record' : 'playback');
  }, [listening]);
  useEffect(
    () => () => {
      voice.stop();
      mediaVoice.stop();
    },
    [voice, mediaVoice],
  );

  async function toggleVoice() {
    primeAudio(); // a user gesture: the voice feedback sounds may play from now on (iOS needs this)
    primeSpeech(); // unlock audio playback during user gesture for hands-free commands
    setVoiceError(null);
    if (listening) {
      voice.stop();
      mediaVoice.stop();
      configureAudioSession('playback');
      return;
    }
    configureAudioSession('play-and-record');
    // Start native SpeechRecognition directly inside the user tap gesture so browsers don't open a
    // redundant temporary getUserMedia stream and re-prompt for microphone permission repeatedly.
    if (voice.supported) {
      voice.start();
      return;
    }
    setVoiceRequesting(true);
    try {
      const perm = await requestMicrophonePermission();
      if (perm === 'denied') {
        micGrantedRef.current = false;
        setVoiceError(voiceErrorMessage('not-allowed'));
        return;
      }
      if (perm === 'granted') {
        micGrantedRef.current = true;
      }
      if (mediaVoice.supported) {
        mediaVoice.start();
        return;
      }
      setVoiceError(voiceErrorMessage('unsupported'));
    } finally {
      setVoiceRequesting(false);
    }
  }

  const found = useMemo(() => (step ? parseDurations(step.text) : []), [step]);
  const stepIngredients = useMemo(
    () => (step ? matchStepIngredients(step.text, recipe.ingredientGroups, factor, options.unit) : []),
    [step, recipe.ingredientGroups, factor, options.unit],
  );
  const suggestions = useMemo(() => {
    const out = found.map((d) => ({ label: d.label, seconds: d.seconds }));
    if (step?.timerSec && !out.some((d) => d.seconds === step.timerSec)) out.unshift({ label: `${Math.round(step.timerSec / 60)} דק׳`, seconds: step.timerSec });
    return out;
  }, [found, step]);

  const timerContext = (suggestion: { label: string; seconds: number } | undefined) => ({
    recipeId: recipe.id,
    stepId: step?.id ?? null,
    stepNumber: index + 1,
    suggestion,
    now: clock(),
  });

  function startTimer(label: string, seconds: number) {
    primeAudio(); // a user gesture: lets the alarm play sound later
    requestTimerNotificationPermission();
    const outcome = startStepTimer(timerStore, timerContext({ label, seconds }));
    if (outcome.ok && outcome.effect === 'started') {
      const msg = formatTimerStartAnnouncement(seconds);
      setTimerNote(`${msg} (${label}).`);
      if (autoRead) speakText(msg);
    } else {
      setTimerNote(outcome.message);
    }
  }

  const lastAutoSpokenIndexRef = useRef<number | null>(null);

  function speakText(text: string, stepNumber?: number): boolean {
    const clean = text.trim();
    if (!clean) return false;
    primeAudio();
    const audioMode = listening ? 'play-and-record' : 'playback';
    configureAudioSession(audioMode);
    return speakStepText(
      clean,
      stepNumber,
      {
        onStart: () => {
          setSpeechBlocked(false);
        },
        onEnd: () => {
          configureAudioSession(listening ? 'play-and-record' : 'playback');
        },
        onBlocked: () => {
          setSpeechBlocked(true);
        },
        onNoHebrewVoice: () => {
          setTimerNote('לא נשמעה הקראה? ודאו שהמכשיר אינו על מצב שקט ושהקול העברי מותקן תחת הגדרות ← נגישות ← תוכן מוקרא ← קולות ← עברית.');
        },
      },
      { audioMode, ...(familyId ? { familyId } : {}) },
    );
  }

  function speakCurrentStep(): boolean {
    return speakText(step?.text ?? '', index + 1);
  }

  function speakStepIngredients(): boolean {
    if (stepIngredients.length > 0) {
      const parts = stepIngredients.map((item) => (item.formattedQty ? `${item.formattedQty} ${item.name}` : item.name));
      return speakText(`מרכיבים לשלב ${index + 1}: ${parts.join(', ')}.`);
    }
    const allParts: string[] = [];
    for (const g of recipe.ingredientGroups) {
      for (const item of g.items) {
        const unit = isCountUnitKey(options.unit.find((u) => u.id === item.unitId)?.systemKey) ? null : labelOf(options.unit, item.unitId);
        const qty = item.qty === null ? null : niceQty(item.qty * factor);
        allParts.push([qty, unit, item.name].filter(Boolean).join(' '));
      }
    }
    if (allParts.length === 0) return false;
    return speakText(`המרכיבים במתכון: ${allParts.join(', ')}.`);
  }

  const autoReadRef = useRef(autoRead);
  const speakTextRef = useRef(speakText);
  const speakCurrentStepRef = useRef(speakCurrentStep);
  useEffect(() => {
    autoReadRef.current = autoRead;
    speakTextRef.current = speakText;
    speakCurrentStepRef.current = speakCurrentStep;
  });

  // Ring, send system notification, and announce completion when a timer finishes.
  const finished = timers.filter((t) => t.state === 'done');
  const doneIds = finished.map((t) => t.id).join(',');
  const doneLabelsKey = finished.map((t) => t.label).join('\n');
  useEffect(() => {
    let newlyDone = false;
    for (const id of doneIds ? doneIds.split(',') : []) {
      if (!rung.current.has(id)) {
        rung.current.add(id);
        newlyDone = true;
      }
    }
    if (newlyDone) {
      const labels = doneLabelsKey ? doneLabelsKey.split('\n') : [];
      ring();
      notifyTimerDone(labels);
      const msg = labels.length === 1 ? `הטיימר הסתיים: ${labels[0]}.` : 'הטיימר הסתיים!';
      queueMicrotask(() => setTimerNote(msg));
      if (autoReadRef.current) speakTextRef.current(msg);
    }
    // Closing the finished timer (or cancelling it by voice) is the dismissal: the melody stops with it.
    if (!doneIds) stopAlarm();
  }, [doneIds, doneLabelsKey]);
  // The melody belongs to this page: leaving cook mode silences it.
  useEffect(() => stopAlarm, []);

  // Announce running timer remaining time every 5 minutes and at the final minute while readout is active.
  const announcedMilestonesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const activeIds = new Set(timers.filter((t) => t.state === 'running' || t.state === 'paused').map((t) => t.id));
    for (const key of [...announcedMilestonesRef.current]) {
      const colon = key.lastIndexOf(':');
      const id = colon >= 0 ? key.slice(0, colon) : key;
      if (!activeIds.has(id)) {
        announcedMilestonesRef.current.delete(key);
      }
    }
    for (const t of timers) {
      if (t.state !== 'running') continue;
      const totalSec = Math.round(t.durationMs / 1000);
      const remSec = Math.ceil(t.remainingMs / 1000);
      if (totalSec > 60 && remSec <= 60 && remSec >= 45) {
        const key = `${t.id}:1m`;
        if (!announcedMilestonesRef.current.has(key)) {
          announcedMilestonesRef.current.add(key);
          const msg = 'נשארה דקה אחרונה בטיימר.';
          queueMicrotask(() => setTimerNote(msg));
          if (autoRead) speakTextRef.current(msg);
        }
        continue;
      }
      const remMin = Math.ceil(remSec / 60);
      if (remMin >= 5 && remMin % 5 === 0 && totalSec >= (remMin + 1) * 60 && remSec <= remMin * 60 && remSec >= remMin * 60 - 15) {
        const key = `${t.id}:${remMin}m`;
        if (!announcedMilestonesRef.current.has(key)) {
          announcedMilestonesRef.current.add(key);
          const msg = `נשארו ${remMin} דקות בטיימר.`;
          queueMicrotask(() => setTimerNote(msg));
          if (autoRead) speakTextRef.current(msg);
        }
      }
    }
  }, [timers, autoRead]);

  // Prefetch neural Hebrew audio for the current and upcoming step so step transitions sound instant.
  useEffect(() => {
    if (!speechSupported || !autoRead) return;
    if (step?.text) prefetchSpeechText(step.text, index + 1, familyId);
    const nextStep = steps[index + 1];
    if (nextStep?.text) prefetchSpeechText(nextStep.text, index + 2, familyId);
  }, [index, autoRead, speechSupported, step?.text, steps, familyId]);

  // Automatically read each step aloud on entering cook mode and on every step change while readout is enabled.
  useEffect(() => {
    if (!speechSupported) return;
    if (!autoRead) {
      lastAutoSpokenIndexRef.current = null;
      stopSpeaking();
      return;
    }
    if (lastAutoSpokenIndexRef.current !== index) {
      lastAutoSpokenIndexRef.current = index;
      speakCurrentStepRef.current();
    }
  }, [index, autoRead, speechSupported]);

  // If the browser blocked un-gestured autoplay on initial entry into Cook Mode, prime and read on the first interaction.
  useEffect(() => {
    if (!speechSupported || !autoRead || !speechBlocked) return;
    const onFirstGesture = () => {
      primeAudio();
      primeSpeech();
      configureAudioSession('playback');
      setSpeechBlocked(false);
      speakCurrentStepRef.current();
    };
    window.addEventListener('pointerdown', onFirstGesture, { once: true, passive: true });
    window.addEventListener('keydown', onFirstGesture, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, [speechSupported, autoRead, speechBlocked]);

  /**
   * Opening the sheet pauses the readout and the microphone; closing it resumes nothing on its own
   * (the person turns them on again). The readout's saved choice for next time is left as it was.
   */
  function openAsk() {
    stopSpeaking();
    setSpeechBlocked(false);
    setAutoReadState(false);
    voice.stop();
    mediaVoice.stop();
    setAskOpen(true);
  }

  function toggleAutoRead() {
    primeAudio();
    primeSpeech();
    if (autoRead) {
      setAutoRead(false);
      setSpeechBlocked(false);
      stopSpeaking();
      return;
    }
    configureAudioSession(listening ? 'play-and-record' : 'playback');
    lastAutoSpokenIndexRef.current = index;
    setSpeechBlocked(false);
    setAutoRead(true);
    speakCurrentStep();
  }

  function scrollToStep() {
    stepRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  /** Carries out a spoken command; false when it was understood but cannot be done now. */
  function runVoiceCommand(c: VoiceCommand): boolean {
    if (c === 'finish') {
      const s = finishState.current;
      if (finishDecision(s) === 'leave' || (s.isLastStep && s.runningTimers === 0)) {
        clearCookProgress(s.recipeId);
        leaveToRecipe(s.recipeId);
      } else {
        setConfirmFinish(true);
        window.scrollTo?.({ top: 0, behavior: 'smooth' });
        // The prompt must not contain a command word (the microphone could hear it): it points at the button instead.
        if (autoRead) speakText('לעזוב את הבישול? לחצו על הכפתור במסך כדי לצאת.');
      }
      return true;
    }
    setConfirmFinish(false);
    if (c === 'next' || c === 'prev') {
      scrollToStep();
      if (c === 'next' ? index >= last : index <= 0) return false; // already at the last (first) step
      go(c === 'next' ? 1 : -1);
      return true;
    }
    if (c === 'read') {
      scrollToStep();
      return speakCurrentStep();
    }
    if (c === 'ingredients') {
      if (recipe.ingredientGroups.length === 0) {
        setTimerNote('אין רשימת מרכיבים במתכון זה.');
        return false;
      }
      const details = ingredientsRef.current;
      if (details) {
        details.open = true;
        details.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
      speakStepIngredients(); // asked for out loud: read whether or not the step readout is on (C5)
      setTimerNote(stepIngredients.length > 0 ? `מציג ומקריא מרכיבים לשלב ${index + 1}.` : 'מציג את רשימת המרכיבים.');
      return true;
    }
    if (c === 'check') {
      const usedIds = new Set<string>();
      for (const s of steps.slice(0, index + 1)) {
        for (const item of matchStepIngredients(s.text, recipe.ingredientGroups, factor, options.unit)) {
          usedIds.add(item.id);
        }
      }
      if (usedIds.size === 0) {
        setTimerNote('לא זוהו מרכיבים לסימון עד שלב זה.');
        return false;
      }
      setChecked((prev) => {
        const next = new Set(prev);
        for (const id of usedIds) next.add(id);
        return next;
      });
      setTimerNote(`סומנו ${usedIds.size} מרכיבים שנוצלו עד שלב ${index + 1}.`);
      return true;
    }
    if (c === 'uncheck') {
      if (stepIngredients.length === 0) {
        setTimerNote(`לא זוהו מרכיבים בשלב ${index + 1} לביטול סימון.`);
        return false;
      }
      const stepIds = new Set(stepIngredients.map((item) => item.id));
      setChecked((prev) => {
        const next = new Set(prev);
        for (const id of stepIds) next.delete(id);
        return next;
      });
      setTimerNote(`בוטל סימון רכיבי שלב ${index + 1}.`);
      return true;
    }
    // The timer commands go through the same rules as the buttons.
    const suggestion = suggestions[0];
    const outcome: TimerOutcome = applyTimerCommand(c, timerStore, timerContext(suggestion));
    setTimerNote(outcome.message);
    if (c === 'timer-start' && outcome.ok && outcome.effect === 'started' && suggestion && autoRead) {
      speakText(formatTimerStartAnnouncement(suggestion.seconds));
    }
    return outcome.ok;
  }

  /** A spoken command with its sounds: a blip when it was caught, then "done" or the low "blocked" tone. Only while listening. */
  function onVoiceCommand(c: VoiceCommand) {
    const sounds = voice.listening || mediaVoice.listening;
    if (sounds) playFeedback('heard');
    const ok = runVoiceCommand(c);
    if (sounds) playFeedback(ok ? 'done' : 'blocked');
  }
  useEffect(() => {
    voiceHandler.current = onVoiceCommand;
  });
  // The note is a short answer, not a permanent banner.
  useEffect(() => {
    if (timerNote === null) return;
    const id = setTimeout(() => setTimerNote(null), 6000);
    return () => clearTimeout(id);
  }, [timerNote]);

  const timerBusy = timerBlocksStart(timers); // one timer at a time: while one runs or is paused, no other can start
  const fullscreenSupported = typeof document !== 'undefined' && typeof document.documentElement.requestFullscreen === 'function';

  // A swipe on the step moves one step: toward the start side is the next one (see cook/swipe.ts).
  // Only a finger (or a pen) swipes: a mouse drag over the text is a selection, and a second finger is a pinch.
  function onSwipeStart(e: PointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    swipe.current = startsOnIgnored(e.target, e.currentTarget) ? null : { x: e.clientX, y: e.clientY, at: e.timeStamp };
  }
  function onSwipeEnd(e: PointerEvent<HTMLElement>) {
    if (e.pointerType === 'mouse' || !e.isPrimary) return;
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const d = swipeStep({ dx: e.clientX - start.x, dy: e.clientY - start.y, ms: e.timeStamp - start.at }, rtl);
    if (d !== 0) go(d);
  }

  function markMade() {
    if (!madeIt) return;
    setMadeError(null);
    // Not awaited: the write lands in the local cache at once (works offline), like on the recipe page.
    const p = addMadeIt(madeIt.user, madeIt.familyId, recipe.id, { displayName: madeIt.myName, date: todayIso(), note: '', imageId: null });
    setMadeDone(true);
    p.catch((err: unknown) => {
      setMadeDone(false);
      setMadeError(dataErrorMessage(err));
    });
  }

  return (
    <div ref={root} className="flex min-h-dvh min-w-0 flex-col bg-paper text-[1.15rem]" data-testid="cook-mode">
      <div data-testid="cook-topbar" data-overlay data-print-hide className="sticky top-0 z-20 min-w-0 border-b border-line bg-surface">
        <div className="mx-auto flex min-h-14 w-full max-w-3xl min-w-0 items-center gap-3 px-3 py-2">
        <a
          href={`#/recipe/${recipe.id}`}
          onClick={() => clearCookProgress(recipe.id)}
          aria-label="יציאה ממצב בישול"
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 font-semibold text-accent-strong"
        >
          <X aria-hidden="true" className="size-6 shrink-0" />
          <span className="hidden sm:inline" aria-hidden="true">
            יציאה ממצב בישול
          </span>
        </a>
        {/* From sm up the link carries its words: a divider keeps it apart from the title. */}
        <span data-testid="cook-topbar-divider" aria-hidden="true" className="hidden h-6 w-px shrink-0 bg-line sm:block" />
        {/* A long title wraps to two lines and is cut after that (an intentional clamp: the bar stays slim). */}
        <h1 data-clamp className="line-clamp-2 min-w-0 flex-1 font-display text-lg leading-tight font-black break-words">
          <bdi>{recipe.title}</bdi>
        </h1>
        {steps.length > 0 && (
          // Not a live region: the step's text below is the one that announces a change (two regions said every step twice).
          <p className="shrink-0 text-base font-semibold text-olive">
            שלב {index + 1} מתוך {steps.length}
          </p>
        )}
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-3 px-4 pt-2.5 pb-[calc(7rem+env(safe-area-inset-bottom))]">
      <div data-testid="cook-controls" className="flex min-w-0 flex-wrap items-center gap-1.5">
        {fullscreenSupported && (
          <button
            type="button"
            aria-label="מסך מלא"
            onClick={() => void root.current?.requestFullscreen().catch(() => {})}
            className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:border-accent sm:text-sm"
          >
            <Maximize aria-hidden="true" className="size-4 shrink-0" />
            <span className="hidden sm:inline">מסך מלא</span>
          </button>
        )}
        <button
          type="button"
          aria-pressed={listening}
          // The visible word leads the name (WCAG 2.5.3), as "הקראה אוטומטית" does below.
          aria-label={voiceRequesting ? 'מבקש מיקרופון…' : listening ? 'קול: כיבוי שליטה קולית' : 'קול: שליטה קולית'}
          disabled={voiceRequesting}
          onClick={() => void toggleVoice()}
          data-testid="voice-control-btn"
          className={`inline-flex min-h-9 min-w-0 shrink-0 items-center justify-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold sm:text-sm ${
            listening ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:border-accent'
          }`}
        >
          {listening ? <MicOff aria-hidden="true" className="size-4 shrink-0" /> : <Mic aria-hidden="true" className="size-4 shrink-0" />}
          <span>{voiceRequesting ? 'מיקרופון…' : 'קול'}</span>
        </button>
        {speechSupported && steps.length > 0 && (
          <>
            <button
              type="button"
              aria-pressed={autoRead}
              aria-label={autoRead ? 'הקראה אוטומטית: פעילה' : 'הקראה אוטומטית: כבויה'}
              onClick={toggleAutoRead}
              data-testid="auto-read-btn"
              className={`inline-flex min-h-9 min-w-0 shrink-0 items-center justify-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold sm:text-sm ${
                autoRead ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:border-accent'
              }`}
            >
              {autoRead ? <Volume2 aria-hidden="true" className="size-4 shrink-0" /> : <VolumeX aria-hidden="true" className="size-4 shrink-0" />}
              <span>הקראה</span>
            </button>
            <button
              type="button"
              aria-label="הקרא את השלב"
              onClick={() => {
                primeAudio();
                primeSpeech();
                setSpeechBlocked(false);
                lastAutoSpokenIndexRef.current = index;
                setAutoRead(true);
                speakCurrentStep();
              }}
              data-testid="speak-step-btn"
              className="inline-flex min-h-9 min-w-0 shrink-0 items-center justify-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:border-accent sm:text-sm"
            >
              <Volume2 aria-hidden="true" className="size-4 shrink-0" />
              <span>הקרא</span>
            </button>
          </>
        )}
        {canAsk && familyId && (
          <button
            type="button"
            onClick={openAsk}
            disabled={!online}
            title={online ? undefined : 'צריך חיבור לרשת'}
            data-testid="cook-ask-btn"
            className="inline-flex min-h-9 min-w-0 shrink-0 items-center justify-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink hover:border-accent disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
          >
            <MessageCircleQuestion aria-hidden="true" className="size-4 shrink-0" />
            <span>שאל על המתכון</span>
          </button>
        )}
        <p data-clamp className="ms-auto min-w-0 truncate text-xs text-ink-muted sm:text-sm" role="status">
          {listening
            ? 'מאזין: הבא · הקודם · הקרא · מרכיבים · סמן · סיום'
            : wake === 'active'
              ? 'מסך דלוק'
              : wake === 'pending'
                ? ''
                : 'געו מדי פעם'}
        </p>
      </div>
      {mediaListening && (
        // S8: the fallback (no speech recognition in this browser) sends short clips to Gemini; say so while it listens.
        <p data-testid="voice-fallback-notice" role="note" className="rounded-xl border border-line bg-sunken px-3 py-2 text-sm text-ink-muted">
          במצב הזה קטעי קול קצרים נשלחים לזיהוי ב-Google. לחיצה נוספת על "קול" מפסיקה את ההאזנה.
        </p>
      )}
      {autoRead && !silentNoticeDismissed && (speechBlocked || (appleDevice && !audioSessionBypassed)) && (
        <Notice tone="info">
          <div data-testid={appleDevice ? 'silent-mode-notice' : 'readout-blocked-notice'} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span>
              {!appleDevice
                ? 'ההקראה מוכנה — געו במסך כדי להתחיל לשמוע את השלב.'
                : speechBlocked
                  ? 'ההקראה מוכנה — יש לבטל מצב שקט במכשיר ולגעת במסך כדי להתחיל לשמוע את השלב.'
                  : 'ההקראה הקולית פועלת — במכשיר זה יש לבטל מצב שקט כדי לשמוע את ההקראה.'}
            </span>
            <Button
              onClick={() => {
                primeAudio();
                primeSpeech();
                configureAudioSession('playback');
                setSilentNoticeDismissed(true);
                setSpeechBlocked(false);
                if (speechBlocked) speakCurrentStep();
              }}
            >
              {appleDevice ? 'ביטלתי מצב שקט / המשך' : 'המשך'}
            </Button>
          </div>
        </Notice>
      )}
      {timerNote && (
        <p role="status" data-testid="timer-note" className="rounded-xl border border-line bg-sunken px-4 py-2 text-base font-semibold">
          {timerNote}
        </p>
      )}
      {confirmFinish && (
        <Notice tone="info">
          <p>לצאת ממצב בישול? המרכיבים שסימנתם יתאפסו והטיימרים לא יוצגו כאן. אמרו "סיום" שוב כדי לצאת, או "הבא" כדי להמשיך.</p>
          <Button
            onClick={() => {
              clearCookProgress(recipe.id);
              leaveToRecipe(recipe.id);
            }}
            className="mt-2"
            data-testid="confirm-leave-btn"
          >
            יציאה מהבישול
          </Button>
        </Notice>
      )}
      {voiceError && <Notice tone="error">{voiceError}</Notice>}

      {finished.length > 0 && (
        <div role="alert" className="flex min-w-0 flex-col gap-2 rounded-xl border border-danger bg-danger-soft px-4 py-3 text-xl font-bold">
          <span className="min-w-0 break-words">
            הטיימר הסתיים: <bdi>{finished.map((t) => t.label).join(', ')}</bdi>
          </span>
          {ringing && (
            <Button onClick={stopAlarm} className="self-start" data-testid="alarm-dismiss">
              <VolumeX aria-hidden="true" className="size-5" />
              השתקת הצלצול
            </Button>
          )}
        </div>
      )}

      {steps.length === 0 ? (
        <p className="text-2xl">אין שלבים במתכון הזה.</p>
      ) : (
        <section
          ref={stepRef}
          aria-labelledby="cook-step-h"
          data-testid="cook-step"
          onPointerDown={onSwipeStart}
          onPointerUp={onSwipeEnd}
          onPointerCancel={() => void (swipe.current = null)}
          className="flex min-w-0 scroll-mt-16 touch-pan-y flex-col gap-5 pointer-coarse:select-none rounded-2xl border border-line bg-surface p-5 shadow-card"
        >
          <h2 id="cook-step-h" className="text-xl font-bold text-olive">
            שלב {index + 1}
          </h2>
          <p className="min-w-0 text-[2rem] leading-snug break-words whitespace-pre-line" aria-live="polite" data-testid="cook-step-text">
            {step?.text}
          </p>
          {stepIngredients.length > 0 && (
            <ul className="flex min-w-0 flex-wrap gap-2" data-testid="cook-step-ingredients" aria-label="כמויות לשלב זה">
              {stepIngredients.map((item) => (
                <li
                  key={item.id}
                  className="inline-flex min-w-0 items-center rounded-full border border-line bg-sunken px-3 py-1 text-base font-medium text-ink"
                >
                  <bdi>{item.name}</bdi>
                  {item.formattedQty ? `: ${item.formattedQty}` : ''}
                </li>
              ))}
            </ul>
          )}
          {suggestions.length > 0 && (
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-wrap gap-2">
                {suggestions.map((s, i) => (
                  <Button
                    key={`${s.seconds}-${i}`}
                    variant="primary"
                    disabled={timerBusy}
                    aria-describedby={timerBusy ? 'timer-busy-note' : undefined}
                    onClick={() => startTimer(s.label, s.seconds)}
                  >
                    <TimerIcon aria-hidden="true" className="size-5" />
                    טיימר {s.label}
                  </Button>
                ))}
              </div>
              {timerBusy && (
                <p id="timer-busy-note" data-testid="timer-busy-note" className="min-w-0 text-base text-ink-muted">
                  {TIMER_BUSY_NOTE}
                </p>
              )}
            </div>
          )}
          {index === last && madeIt && (
            <div className="flex min-w-0 flex-col gap-2">
              {madeDone ? (
                <p role="status" className="font-semibold text-olive">
                  נרשם: הכנתי את זה
                </p>
              ) : (
                <Button onClick={markMade} className="self-start">
                  <CookingPot aria-hidden="true" className="size-5" />
                  הכנתי את זה
                </Button>
              )}
              {madeError && <Notice tone="error">{madeError}</Notice>}
            </div>
          )}
        </section>
      )}

      {timers.length > 0 && (
        <section aria-labelledby="timers-h" className="flex min-w-0 flex-col gap-3">
          <h2 id="timers-h" className="text-2xl font-bold">
            טיימרים
          </h2>
          <ul className="flex min-w-0 flex-col gap-2">
            {timers.map((t) => (
              <TimerRow key={t.id} t={t} now={now} />
            ))}
          </ul>
        </section>
      )}

      {recipe.ingredientGroups.length > 0 && (
        <details ref={ingredientsRef} data-testid="cook-ingredients" className="min-w-0 scroll-mt-16 rounded-2xl bg-sunken p-5" open>
          <summary className="flex min-h-11 cursor-pointer items-center text-2xl font-bold">רכיבים</summary>
          {baseServings !== null && (
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-base font-semibold">מנות:</span>
              <Button aria-label="פחות מנות" disabled={servings <= 1} onClick={() => setServings((s) => Math.max(1, s - 1))}>
                <Minus aria-hidden="true" className="size-4" />
              </Button>
              <span className="min-w-8 text-center font-bold tabular-nums" dir="ltr" data-testid="cook-servings">
                {servings}
              </span>
              <Button aria-label="יותר מנות" disabled={servings >= 200} onClick={() => setServings((s) => Math.min(200, s + 1))}>
                <Plus aria-hidden="true" className="size-4" />
              </Button>
              {servings !== baseServings && (
                <Button onClick={() => setServings(baseServings)}>איפוס ({baseServings})</Button>
              )}
            </div>
          )}
          {recipe.ingredientGroups.map((g) => (
            <fieldset key={g.id} className="mt-3 min-w-0">
              {g.title && <legend className="mb-1 text-lg font-bold text-olive">{g.title}</legend>}
              <ul className="flex min-w-0 flex-col">
                {g.items.map((item) => {
                  const unit = isCountUnitKey(options.unit.find((u) => u.id === item.unitId)?.systemKey) ? null : labelOf(options.unit, item.unitId);
                  const qty = item.qty === null ? null : item.qty * factor;
                  const on = checked.has(item.id);
                  return (
                    <li key={item.id} className="min-w-0 border-b border-line last:border-b-0">
                      <label className={`flex min-h-12 min-w-0 items-center gap-3 py-1 text-xl ${on ? 'text-ink-muted line-through' : ''}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() =>
                            setChecked((s) => {
                              const n = new Set(s);
                              if (n.has(item.id)) n.delete(item.id);
                              else n.add(item.id);
                              return n;
                            })
                          }
                          className="size-6 shrink-0 accent-accent"
                        />
                        <span className="min-w-0 break-words">
                          {qty !== null && <bdi data-qty>{niceQty(qty)}</bdi>} {unit && <bdi>{unit}</bdi>} <bdi>{item.name}</bdi>
                          {item.optional && (
                            <>
                              {' '}
                              <span className="inline-flex items-center rounded-full border border-line bg-surface px-2 py-0.5 text-sm font-medium text-ink-muted">
                                אופציונלי
                              </span>
                            </>
                          )}
                          {item.note && (
                            // As on the recipe page: the ingredient's note, muted, in parentheses.
                            <span className="ms-2 text-base text-ink-muted">
                              (<bdi>{item.note}</bdi>)
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
        </details>
      )}
      </div>

      {steps.length > 0 && (
        // At the thumb, with the home-indicator inset. "הקודם" comes first in the DOM, so in right-to-left "הבא" sits on the left.
        <div data-testid="cook-bottombar" data-save-bar data-overlay data-print-hide className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] ps-[env(safe-area-inset-right)] pe-[env(safe-area-inset-left)]">
          <div className="mx-auto flex max-w-3xl items-stretch gap-3 px-4 py-3">
            <Button onClick={() => go(-1)} disabled={index === 0} className="min-h-14 flex-1 text-xl">
              <ChevronRight aria-hidden="true" className="size-6" />
              הקודם
            </Button>
            {index < last ? (
              <Button variant="primary" onClick={() => go(1)} className="min-h-14 flex-[2] text-xl">
                הבא
                <ChevronLeft aria-hidden="true" className="size-6" />
              </Button>
            ) : (
              <a
                href={`#/recipe/${recipe.id}`}
                className="inline-flex min-h-14 min-w-0 flex-[2] items-center justify-center gap-2 rounded-full border border-accent bg-accent px-5 text-xl font-semibold text-on-accent no-underline hover:bg-accent-strong"
              >
                סיימתי
              </a>
            )}
          </div>
        </div>
      )}
      {askOpen && familyId && (
        <Suspense fallback={null}>
          <AskRecipeSheet familyId={familyId} recipe={recipe} options={options} online={online} onClose={() => setAskOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
