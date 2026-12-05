import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import type { VoiceCommand, VoiceControl } from '../cook/voice';
import { resetSpeechStateForTests } from '../cook/speech';

// S8: what cook mode tells the person about the voice fallback (clips go to Google).
// The fallback itself is a fake here: it starts and stops, and hands commands to the page.
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../community/api', () => ({ addMadeIt: vi.fn(async () => {}) }));
const fallback = vi.hoisted(() => ({ onCommand: null as ((c: VoiceCommand) => void) | null }));
vi.mock('../cook/mediaVoice', () => ({
  createMediaVoiceControl: (onCommand: (c: VoiceCommand) => void): VoiceControl => {
    fallback.onCommand = onCommand;
    const subs = new Set<() => void>();
    let on = false;
    const set = (v: boolean) => {
      on = v;
      for (const s of subs) s();
    };
    return {
      supported: true,
      get listening() {
        return on;
      },
      start: () => set(true),
      stop: () => set(false),
      subscribe: (cb) => {
        subs.add(cb);
        return () => subs.delete(cb);
      },
    };
  },
}));

const { CookModePage } = await import('./CookModePage');
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RECIPE: Recipe = {
  id: 'rCookPriv7Qx2Lm9Rt8',
  title: 'שקשוקה',
  story: '',
  fromPerson: '',
  servings: 2,
  prepMin: 5,
  cookMin: 15,
  kashrut: 'parve',
  ingredientGroups: [{ id: 'g7Hq2LmZ0a', title: '', items: [{ id: 'i4Cp9kX93p', qty: 4, unitId: null, name: 'ביצים', note: '' }] }],
  steps: [
    { id: 'sA1b2C3d4E', text: 'מטגנים בצל ופלפל במחבת.', timerSec: null, imageId: null },
    { id: 'sF5g6H7i8J', text: 'שוברים את הביצים לתוך הרוטב ומכסים.', timerSec: null, imageId: null },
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
  createdBy: 'uAlice8f2LmZ0aTqXy12',
  createdAt: null,
  updatedBy: 'uAlice8f2LmZ0aTqXy12',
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
const OPTIONS: OptionLists = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [], aisle: [], meal: [] };

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  localStorage.clear();
  sessionStorage.clear();
  resetSpeechStateForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<CookModePage recipe={RECIPE} options={OPTIONS} familyId="fA7kQ2mZ9xLp3Rt8Wv1N" />));
  return host;
}
const byId = (id: string) => host?.querySelector(`[data-testid="${id}"]`) ?? null;

describe('S8: the voice fallback says what it sends', () => {
  it('while the fallback listens, a notice says short clips go to Google; it goes away when the voice is off', async () => {
    // No SpeechRecognition here (as in iOS home-screen apps): the voice button starts the fallback.
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) } });
    render();
    expect(byId('voice-fallback-notice')).toBeNull();
    await act(async () => {
      (byId('voice-control-btn') as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(byId('voice-control-btn')?.getAttribute('aria-pressed')).toBe('true');
    expect(byId('voice-fallback-notice')?.textContent).toBe('במצב הזה קטעי קול קצרים נשלחים לזיהוי ב-Google. לחיצה נוספת על "קול" מפסיקה את ההאזנה.');
    await act(async () => {
      (byId('voice-control-btn') as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(byId('voice-fallback-notice')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// C5: the readout (step text goes to Google for the neural voice) starts off until the person
// first chooses, and the choice is remembered on this device.
const READOUT_KEY = 'cookbook.cookReadout';

function stubBrowserSpeech() {
  const spoken: string[] = [];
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
  vi.stubGlobal('speechSynthesis', {
    speaking: false,
    pending: false,
    paused: false,
    cancel: vi.fn(),
    resume: vi.fn(),
    // A good local Hebrew voice: the page speaks with it, nothing goes to the Worker.
    getVoices: vi.fn(() => [{ name: 'Carmit (Enhanced)', voiceURI: 'carmit-enhanced', lang: 'he-IL', localService: true } as SpeechSynthesisVoice]),
    speak: vi.fn((u: FakeUtterance) => {
      if (u.volume > 0) spoken.push(u.text);
      u.onend?.();
    }),
    addEventListener: vi.fn(),
  });
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  return spoken;
}
const unmount = () => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
};
const pressed = () => byId('auto-read-btn')?.getAttribute('aria-pressed');

describe('C5: the readout is on until the person turns it off, and the choice is remembered', () => {
  it('first visit: on, and the step is read', () => {
    const spoken = stubBrowserSpeech();
    render();
    expect(pressed()).toBe('true');
    expect(spoken).toEqual(['שלב 1: מטגנים בצל ופלפל במחבת.']);
  });

  it('turning it off is remembered on the next visit (nothing read); turning it on again is remembered too', () => {
    const spoken = stubBrowserSpeech();
    render();
    act(() => (byId('auto-read-btn') as HTMLButtonElement).click());
    expect(pressed()).toBe('false');
    expect(localStorage.getItem(READOUT_KEY)).toBe('off');
    unmount();

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render();
    expect(pressed()).toBe('false');
    expect(spoken).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    act(() => (byId('auto-read-btn') as HTMLButtonElement).click());
    expect(localStorage.getItem(READOUT_KEY)).toBe('on');
    unmount();

    render();
    expect(pressed()).toBe('true');
  });

  it('"הקרא" (read this step) turns a stored "off" back on, and that is remembered too', () => {
    stubBrowserSpeech();
    localStorage.setItem(READOUT_KEY, 'off');
    render();
    expect(pressed()).toBe('false');
    act(() => (byId('speak-step-btn') as HTMLButtonElement).click());
    expect(pressed()).toBe('true');
    expect(localStorage.getItem(READOUT_KEY)).toBe('on');
  });

  it('storage that throws (private mode, blocked site data): on, and the button still works for this visit', () => {
    const spoken = stubBrowserSpeech();
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    };
    vi.stubGlobal('localStorage', broken);
    render();
    expect(pressed()).toBe('true');
    expect(spoken).toHaveLength(1);
    act(() => (byId('auto-read-btn') as HTMLButtonElement).click());
    expect(pressed()).toBe('false');
  });

  it('the "מרכיבים" command reads the ingredients even with the readout off', () => {
    const spoken = stubBrowserSpeech();
    localStorage.setItem(READOUT_KEY, 'off');
    render();
    expect(pressed()).toBe('false');
    act(() => fallback.onCommand?.('ingredients'));
    expect(spoken).toEqual(['המרכיבים במתכון: 4 ביצים.']);
    expect(pressed()).toBe('false');
  });
});

describe('C5: the "turn off silent mode" notice is for Apple devices only', () => {
  const asDevice = (userAgent: string, platform: string, maxTouchPoints: number) =>
    vi.stubGlobal('navigator', { userAgent, platform, maxTouchPoints, language: 'he-IL', onLine: true });
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';

  it('Android, readout on: no silent-mode notice', () => {
    stubBrowserSpeech();
    asDevice(ANDROID, 'Linux armv8l', 5);
    localStorage.setItem(READOUT_KEY, 'on');
    render();
    expect(pressed()).toBe('true');
    expect(byId('silent-mode-notice')).toBeNull();
  });

  it('iPhone, readout on: the notice asks to turn off silent mode', () => {
    stubBrowserSpeech();
    asDevice(IPHONE, 'iPhone', 5);
    localStorage.setItem(READOUT_KEY, 'on');
    render();
    expect(byId('silent-mode-notice')?.textContent).toContain('מצב שקט');
  });

  it('iPhone, readout off: no notice (nothing will be read)', () => {
    stubBrowserSpeech();
    asDevice(IPHONE, 'iPhone', 5);
    localStorage.setItem(READOUT_KEY, 'off');
    render();
    expect(byId('silent-mode-notice')).toBeNull();
  });
});
