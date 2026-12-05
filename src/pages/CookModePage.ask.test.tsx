import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READOUT_PREF_KEY } from '../cook/readoutPref';
import { resetSpeechStateForTests } from '../cook/speech';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

// "שאל על המתכון" in cook mode: opening the sheet pauses the readout and the microphone, and
// closing it turns neither back on (the person does). The readout's remembered choice stays.

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../community/api', () => ({ addMadeIt: vi.fn(async () => {}) }));
vi.mock('../advisor/AskRecipeSheet', () => ({
  default: ({ onClose, familyId }: { onClose: () => void; familyId: string }) => (
    <div role="dialog" data-testid="fake-ask-sheet" data-family={familyId}>
      <button type="button" onClick={onClose}>
        סגירה
      </button>
    </div>
  ),
}));

const { CookModePage } = await import('./CookModePage');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAM = 'fM3nQ8zLp2Rt7Wv1Xk4J';
const OPTIONS: OptionLists = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [], aisle: [], meal: [] };
const RECIPE: Recipe = {
  ...EMPTY_CONTENT,
  id: 'rShak5hNc4Ye2UbQ56xT',
  title: 'שקשוקה',
  servings: 4,
  ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 6, unitId: null, name: 'ביצים', note: '' }] }],
  steps: [
    { id: 's1', text: 'מטגנים בצל ופלפל.', timerSec: null, imageId: null },
    { id: 's2', text: 'שוברים את הביצים ומכסים.', timerSec: null, imageId: null },
  ],
  source: MANUAL_SOURCE,
  createdBy: 'u1',
  updatedBy: 'u1',
  version: 1,
  schemaVersion: 2,
  createdAt: null,
  updatedAt: null,
  deletedAt: null,
  deletedBy: null,
  layout: null,
  parentRecipeId: null,
  versionLabel: '',
  createdAtRaw: null,
};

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
  vi.unstubAllGlobals();
});

function stubSpeech() {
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
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    cancel: vi.fn(),
    resume: vi.fn(),
    getVoices: vi.fn(() => [{ name: 'Carmit (Siri)', voiceURI: 'siri', lang: 'he-IL', localService: true } as SpeechSynthesisVoice]),
    speak: vi.fn((u: FakeUtterance) => {
      if (u.volume > 0) spoken.push(u.text);
      u.onend?.();
    }),
    addEventListener: vi.fn(),
  };
  vi.stubGlobal('speechSynthesis', synth);
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  const stops: number[] = [];
  class FakeRec {
    lang = '';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    start() {}
    stop() {
      stops.push(1);
    }
    abort() {
      stops.push(1);
    }
  }
  vi.stubGlobal('SpeechRecognition', FakeRec);
  return { synth, spoken, stops };
}

function render(props: { canAsk?: boolean; familyId?: string } = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<CookModePage recipe={RECIPE} options={OPTIONS} {...props} />));
}
const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe('cook mode: "שאל על המתכון"', () => {
  it('is there only when the AI is configured and the book is known', () => {
    stubSpeech();
    render({ familyId: FAM });
    expect(byId('cook-ask-btn')).toBeNull();
    act(() => root?.unmount());
    render({ canAsk: true });
    expect(byId('cook-ask-btn')).toBeNull();
    act(() => root?.unmount());
    render({ canAsk: true, familyId: FAM });
    expect(byId('cook-ask-btn')?.textContent).toBe('שאל על המתכון');
  });

  it('opening pauses the readout and the microphone; closing turns neither back on', async () => {
    const { synth, spoken } = stubSpeech();
    localStorage.setItem(READOUT_PREF_KEY, 'on');
    render({ canAsk: true, familyId: FAM });
    expect(spoken).toEqual(['שלב 1: מטגנים בצל ופלפל.']);
    act(() => byId('voice-control-btn')?.click());
    expect(byId('voice-control-btn')?.getAttribute('aria-pressed')).toBe('true');
    expect(byId('auto-read-btn')?.getAttribute('aria-pressed')).toBe('true');

    const cancelsBefore = synth.cancel.mock.calls.length;
    await act(async () => {
      byId('cook-ask-btn')?.click();
    });
    expect(byId('fake-ask-sheet')?.dataset.family).toBe(FAM);
    expect(synth.cancel.mock.calls.length).toBeGreaterThan(cancelsBefore);
    expect(byId('auto-read-btn')?.getAttribute('aria-pressed')).toBe('false');
    expect(byId('voice-control-btn')?.getAttribute('aria-pressed')).toBe('false');
    // The arrow keys do not move the steps behind the sheet.
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(document.body.textContent).toContain('שלב 1 מתוך 2');

    await act(async () => {
      byId('fake-ask-sheet')?.querySelector('button')?.click();
    });
    expect(byId('fake-ask-sheet')).toBeNull();
    expect(byId('auto-read-btn')?.getAttribute('aria-pressed')).toBe('false');
    expect(byId('voice-control-btn')?.getAttribute('aria-pressed')).toBe('false');
    expect(spoken).toEqual(['שלב 1: מטגנים בצל ופלפל.']);
    // The choice remembered on this device is not changed by the pause.
    expect(localStorage.getItem(READOUT_PREF_KEY)).toBe('on');
  });

  it('offline: the button is disabled', () => {
    stubSpeech();
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    render({ canAsk: true, familyId: FAM });
    expect((byId('cook-ask-btn') as HTMLButtonElement | null)?.disabled).toBe(true);
  });
});
