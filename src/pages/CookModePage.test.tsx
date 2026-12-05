import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { resetSpeechStateForTests } from '../cook/speech';
import { READOUT_PREF_KEY } from '../cook/readoutPref';
import { matchCommand } from '../cook/voice';

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../community/api', () => ({ addMadeIt: vi.fn(async () => {}) }));

const { CookModePage } = await import('./CookModePage');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECIPE: Recipe = {
  id: 'rCookTest0000000001',
  title: 'חביתה',
  story: '',
  fromPerson: '',
  servings: 2,
  prepMin: 5,
  cookMin: 5,
  kashrut: 'parve',
  ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 2, unitId: null, name: 'ביצים', note: '' }] }],
  steps: [
    { id: 's1', text: 'טורפים את הביצים בקערה.', timerSec: null, imageId: null },
    { id: 's2', text: 'מטגנים במחבת חמה במשך 3 דקות.', timerSec: null, imageId: null },
  ],
  dietIds: [],
  occasionIds: [],
  courseIds: [],
  mainIngredientIds: [],
  cuisineIds: [],
  shabbatKeepWarm: false,
  makeAhead: false,
  servedCold: false,
  passover: null,
  coverImageId: null,
  originalScanIds: [],
  source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
  createdBy: 'u1',
  createdAt: null,
  updatedBy: 'u1',
  updatedAt: null,
  version: 1,
  versionLabel: '',
  parentRecipeId: null,
  layout: null,
  createdAtRaw: null,
  schemaVersion: 2,
  deletedAt: null,
  deletedBy: null,
};

const OPTIONS: OptionLists = {
  course: [],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  unit: [],
  aisle: [],
  meal: [],
};

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  window.location.hash = '';
  localStorage.clear();
  sessionStorage.clear();
  resetSpeechStateForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * The page's text-to-speech readout. By default every utterance ends at once (the microphone then ignores the
 * room for a further 700ms: call `heardAfterReadout()`); with `autoEnd: false` it plays until `endAll()`.
 */
function stubBrowserSpeech({ autoEnd = true }: { autoEnd?: boolean } = {}) {
  const spoken: string[] = [];
  const playing: { onend: (() => void) | null }[] = [];
  class FakeUtterance {
    text: string;
    lang = '';
    rate = 1;
    pitch = 1;
    volume = 1;
    voice: SpeechSynthesisVoice | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor(text = '') {
      this.text = text;
    }
  }
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    cancel: vi.fn(),
    resume: vi.fn(),
    getVoices: vi.fn(() => [{ name: 'Carmit (Siri)', voiceURI: 'siri', lang: 'he-IL', localService: true } as SpeechSynthesisVoice]),
    speak: vi.fn((u: FakeUtterance) => {
      if (u.volume > 0) spoken.push(u.text);
      if (autoEnd) u.onend?.();
      else playing.push(u);
    }),
    addEventListener: vi.fn(),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  const endAll = () => {
    for (const u of playing.splice(0)) u.onend?.();
  };
  return { synth, spoken, endAll };
}

/** C5: the readout is off until chosen; these tests start where the person turned it on before (remembered per device). */
function readoutChosenOn(): void {
  localStorage.setItem(READOUT_PREF_KEY, 'on');
}

/** The microphone ignores the readout and the 700ms after it: move the clock past that (needs fake Date). */
function heardAfterReadout(): void {
  vi.setSystemTime(Date.now() + 800);
}

describe('CookModePage auto-readout defaults', () => {
  it('with the readout chosen on before, it speaks the step on entry and each step on navigation', () => {
    const { spoken } = stubBrowserSpeech();
    readoutChosenOn();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);

    act(() => {
      root?.render(<CookModePage recipe={RECIPE} options={OPTIONS} />);
    });

    const toggle = host.querySelector('[data-testid="auto-read-btn"]') as HTMLButtonElement | null;
    expect(toggle?.getAttribute('aria-pressed')).toBe('true');
    expect(spoken).toEqual(['שלב 1: טורפים את הביצים בקערה.']);

    const nextBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('הבא'));
    expect(nextBtn).toBeDefined();
    act(() => {
      nextBtn?.click();
    });
    expect(spoken).toEqual([
      'שלב 1: טורפים את הביצים בקערה.',
      'שלב 2: מטגנים במחבת חמה במשך 3 דקות.',
    ]);

    act(() => {
      toggle?.click();
    });
    expect(toggle?.getAttribute('aria-pressed')).toBe('false');

    const prevBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('הקודם'));
    act(() => {
      prevBtn?.click();
    });
    expect(spoken).toHaveLength(2);
  });

  it('supports compact controls row plus "מרכיבים" and "סמן" voice commands', () => {
    const { spoken } = stubBrowserSpeech();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    let recInstance: FakeRec | null = null;
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor() {
        FakeRec.setLatest(this);
      }
      static setLatest(inst: FakeRec) {
        recInstance = inst;
      }
      start() {}
      stop() {}
      emit(t: string) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
      }
    }
    vi.stubGlobal('SpeechRecognition', FakeRec);
    const say = (t: string) => {
      heardAfterReadout();
      recInstance?.emit(t);
    };

    const multiStepRecipe: Recipe = {
      ...RECIPE,
      ingredientGroups: [
        {
          id: 'g1',
          title: '',
          items: [
            { id: 'i1', qty: 2, unitId: null, name: 'ביצים', note: '' },
            { id: 'i2', qty: 1, unitId: null, name: 'קמח', note: '' },
          ],
        },
      ],
      steps: [
        { id: 's1', text: 'טורפים את הביצים בקערה.', timerSec: null, imageId: null },
        { id: 's2', text: 'מוסיפים קמח ומערבבים.', timerSec: null, imageId: null },
      ],
    };

    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(<CookModePage recipe={multiStepRecipe} options={OPTIONS} />);
    });

    const controls = host.querySelector('[data-testid="cook-controls"]');
    expect(controls).not.toBeNull();
    expect(controls?.querySelector('[data-testid="voice-control-btn"]')?.textContent).toBe('קול');
    expect(controls?.querySelector('[data-testid="auto-read-btn"]')?.textContent).toBe('הקראה');
    expect(controls?.querySelector('[data-testid="speak-step-btn"]')?.textContent).toBe('הקרא');
    // WCAG 2.5.3 (label in name, axe label-content-name-mismatch): the visible word is a whole word of
    // the accessible name, so "say what you see" voice control finds the button.
    for (const id of ['voice-control-btn', 'auto-read-btn', 'speak-step-btn']) {
      const b = controls?.querySelector(`[data-testid="${id}"]`);
      const words = (b?.getAttribute('aria-label') ?? '').split(/[\s:]+/);
      expect(words, id).toContain(b?.textContent);
    }

    const details = host.querySelector('[data-testid="cook-ingredients"]') as HTMLDetailsElement;
    const stepSection = host.querySelector('[data-testid="cook-step"]') as HTMLElement;
    const scrollToIngredients = vi.fn();
    const scrollToStep = vi.fn();
    details.scrollIntoView = scrollToIngredients;
    stepSection.scrollIntoView = scrollToStep;
    details.open = false;

    const voiceBtn = host.querySelector('[data-testid="voice-control-btn"]') as HTMLButtonElement;
    act(() => {
      voiceBtn.click();
    });
    expect(voiceBtn.getAttribute('aria-pressed')).toBe('true');

    // "מרכיבים" opens & scrolls to ingredients and speaks step 1's matched ingredient ("ביצים").
    act(() => {
      say('מרכיבים');
    });
    expect(details.open).toBe(true);
    expect(scrollToIngredients).toHaveBeenCalledTimes(1);
    expect(spoken.at(-1)).toContain('ביצים');
    expect(spoken.at(-1)).not.toContain('קמח');

    // Advance to step 2 ("המשך" / "הבא") -> scrolls back up to preparation step and allows "סמן".
    const checkboxes = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checkboxes.map((c) => c.checked)).toEqual([false, false]);
    act(() => {
      say('המשך');
    });
    expect(scrollToStep).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="cook-step-text"]')?.textContent).toBe('מוסיפים קמח ומערבבים.');

    // "חזרה" scrolls back to preparation step 1 as well.
    act(() => {
      say('חזרה');
    });
    expect(scrollToStep).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-testid="cook-step-text"]')?.textContent).toBe('טורפים את הביצים בקערה.');

    act(() => {
      say('הבא');
    });
    expect(scrollToStep).toHaveBeenCalledTimes(3);
    act(() => {
      say('סמן');
    });
    expect(checkboxes.map((c) => c.checked)).toEqual([true, true]);

    // On step 2 ("קמח"), "בטל סימון" unchecks only step 2's ingredients while keeping step 1 ("ביצים") checked.
    act(() => {
      say('בטל סימון');
    });
    expect(checkboxes.map((c) => c.checked)).toEqual([true, false]);

    // On the last step with no running timers, "סיימתי" leaves Cook Mode immediately even with checked ingredients.
    act(() => {
      say('סיימתי');
    });
    expect(window.location.hash).toBe(`#/recipe/${multiStepRecipe.id}`);
  });

  it('asks and speaks confirmation on early-step "סיום" with checked boxes, then exits on "סיימתי"', () => {
    const { spoken } = stubBrowserSpeech();
    readoutChosenOn();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    let recInstance: FakeRec | null = null;
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      constructor() {
        FakeRec.setLatest(this);
      }
      static setLatest(inst: FakeRec) {
        recInstance = inst;
      }
      start() {}
      stop() {}
      emit(t: string) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
      }
    }
    vi.stubGlobal('SpeechRecognition', FakeRec);
    const say = (t: string) => {
      heardAfterReadout();
      recInstance?.emit(t);
    };

    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(<CookModePage recipe={RECIPE} options={OPTIONS} />);
    });

    const voiceBtn = host.querySelector('[data-testid="voice-control-btn"]') as HTMLButtonElement;
    act(() => {
      voiceBtn.click();
    });

    const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    act(() => {
      checkbox.click();
    });
    expect(checkbox.checked).toBe(true);

    window.location.hash = `#/recipe/${RECIPE.id}/cook`;
    act(() => {
      say('סיום');
    });
    expect(host.textContent).toContain('לצאת ממצב בישול?');
    expect(scrollTo).toHaveBeenCalled();
    expect(spoken.at(-1)).toContain('לעזוב את הבישול?');
    // Nothing the app says contains a word the microphone would take as a command.
    for (const s of spoken) expect(matchCommand(s)).toBeNull();
    expect(window.location.hash).toBe(`#/recipe/${RECIPE.id}/cook`);

    // The spoken prompt points at a button, so leaving does not depend on the microphone hearing a word.
    const leaveBtn = host.querySelector('[data-testid="confirm-leave-btn"]') as HTMLButtonElement | null;
    expect(leaveBtn).not.toBeNull();
    act(() => {
      leaveBtn?.click();
    });
    expect(window.location.hash).toBe(`#/recipe/${RECIPE.id}`);
    window.location.hash = `#/recipe/${RECIPE.id}/cook`;

    act(() => {
      say('סיימתי');
    });
    expect(window.location.hash).toBe(`#/recipe/${RECIPE.id}`);
  });

  it('announces timer start, every 5 minutes, final minute, completion speech, ring and notification when readout is enabled', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    const { spoken } = stubBrowserSpeech();
    readoutChosenOn();

    const oscStarts: number[] = [];
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => {});
      createOscillator() {
        return {
          type: 'sine',
          frequency: { value: 0 },
          connect: vi.fn(),
          start: vi.fn((t: number) => oscStarts.push(t)),
          stop: vi.fn(),
        };
      }
      createGain() {
        return {
          gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
          connect: vi.fn(),
        };
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);

    const notifCalls: unknown[][] = [];
    class FakeNotification {
      static permission = 'granted';
      static requestPermission = vi.fn(async () => 'granted');
      readonly title: unknown;
      constructor(...args: unknown[]) {
        this.title = args[0];
        notifCalls.push(args);
      }
    }
    vi.stubGlobal('Notification', FakeNotification);

    const timedRecipe: Recipe = {
      ...RECIPE,
      id: 'rCookTimerTest0001',
      steps: [{ id: 's1', text: 'אופים במשך 10 דקות.', timerSec: null, imageId: null }],
    };

    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(<CookModePage recipe={timedRecipe} options={OPTIONS} />);
    });

    const startBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('טיימר'));
    expect(startBtn).toBeDefined();
    await act(async () => {
      startBtn?.click();
      await Promise.resolve();
    });
    expect(spoken.at(-1)).toBe('הזמן נקבע ל-10 דקות');

    // Advance 5 minutes -> 5 minutes remaining milestone
    await act(async () => {
      vi.advanceTimersByTime(5 * 60 * 1000);
      await Promise.resolve();
    });
    expect(spoken).toContain('נשארו 5 דקות בטיימר.');
    expect(spoken.filter((s) => s === 'נשארו 5 דקות בטיימר.')).toHaveLength(1);

    // Advance 4 minutes -> final minute milestone
    await act(async () => {
      vi.advanceTimersByTime(4 * 60 * 1000);
      await Promise.resolve();
    });
    expect(spoken).toContain('נשארה דקה אחרונה בטיימר.');
    expect(spoken.filter((s) => s === 'נשארה דקה אחרונה בטיימר.')).toHaveLength(1);

    // Advance final minute -> timer completes: rings, notifies, and speaks completion
    await act(async () => {
      vi.advanceTimersByTime(60 * 1000);
      await Promise.resolve();
    });
    expect(oscStarts.length).toBeGreaterThan(0);
    expect(notifCalls.length).toBeGreaterThanOrEqual(1);
    expect(notifCalls[0]?.[0]).toBe('הטיימר הסתיים!');
    expect(spoken.at(-1)).toContain('הטיימר הסתיים:');
    // None of the announcements contains a word the microphone would take as a command.
    for (const line of spoken) expect(matchCommand(line)).toBeNull();

    // Clean up shared module timer store for subsequent tests
    const closeBtn = host.querySelector('button[aria-label^="סגירה:"]') as HTMLButtonElement | null;
    act(() => {
      closeBtn?.click();
    });
  });

  it('the microphone ignores the readout of the app itself: a command heard while it speaks (or right after) does nothing, the next one works', () => {
    const { endAll } = stubBrowserSpeech({ autoEnd: false });
    readoutChosenOn();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T10:00:00Z'));
    let recInstance: FakeRec | null = null;
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor() {
        FakeRec.setLatest(this);
      }
      static setLatest(inst: FakeRec) {
        recInstance = inst;
      }
      start() {}
      stop() {}
      emit(t: string) {
        this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: t }], { isFinal: true })] });
      }
    }
    vi.stubGlobal('SpeechRecognition', FakeRec);

    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => {
      root?.render(<CookModePage recipe={RECIPE} options={OPTIONS} />);
    });
    const voiceBtn = host.querySelector('[data-testid=voice-control-btn]') as HTMLButtonElement;
    act(() => {
      voiceBtn.click();
    });
    const stepText = () => host?.querySelector('[data-testid="cook-step-text"]')?.textContent;
    expect(stepText()).toBe('טורפים את הביצים בקערה.');

    // Step 1 is being read aloud (the step text could say anything, e.g. "הבא"): the microphone must not act on it.
    act(() => {
      recInstance?.emit('הבא');
    });
    expect(stepText()).toBe('טורפים את הביצים בקערה.');

    // The readout ends; the room still echoes for ~700ms.
    act(() => {
      endAll();
      vi.setSystemTime(Date.now() + 500);
      recInstance?.emit('הבא');
    });
    expect(stepText()).toBe('טורפים את הביצים בקערה.');

    // After that the person is heard again.
    act(() => {
      vi.setSystemTime(Date.now() + 300);
      recInstance?.emit('הבא');
    });
    expect(stepText()).toBe('מטגנים במחבת חמה במשך 3 דקות.');
  });

  it('keeps the iOS audio session on play-and-record while the microphone listens, and hands it back to auto on leaving', () => {
    stubBrowserSpeech();
    const session = { type: 'auto' };
    Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true });
    class FakeRec {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      start() {}
      stop() {}
    }
    vi.stubGlobal('SpeechRecognition', FakeRec);

    try {
      host = document.createElement('div');
      document.body.append(host);
      root = createRoot(host);
      act(() => {
        root?.render(<CookModePage recipe={RECIPE} options={OPTIONS} />);
      });
      expect(session.type).toBe('playback'); // the microphone is off: readout and alarm use the media channel

      const voiceBtn = host.querySelector('[data-testid="voice-control-btn"]') as HTMLButtonElement;
      act(() => {
        voiceBtn.click();
      });
      expect(voiceBtn.getAttribute('aria-pressed')).toBe('true');
      expect(session.type).toBe('play-and-record');

      // Every tap that primes the audio (the readout button, a step change that reads aloud) must keep it that way.
      const readBtn = host.querySelector('[data-testid="speak-step-btn"]') as HTMLButtonElement;
      act(() => {
        readBtn.click();
      });
      const autoBtn = host.querySelector('[data-testid="auto-read-btn"]') as HTMLButtonElement;
      act(() => {
        autoBtn.click();
        autoBtn.click();
      });
      expect(session.type).toBe('play-and-record');

      // Turning the microphone off may go back to playback.
      act(() => {
        voiceBtn.click();
      });
      expect(voiceBtn.getAttribute('aria-pressed')).toBe('false');
      expect(session.type).toBe('playback');

      act(() => {
        voiceBtn.click();
      });
      expect(session.type).toBe('play-and-record');
      act(() => root?.unmount());
      root = null;
      expect(session.type).toBe('auto');
    } finally {
      delete (navigator as unknown as { audioSession?: unknown }).audioSession;
    }
  });
});
