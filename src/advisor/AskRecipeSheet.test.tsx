import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ImportError } from '../import/api';
import { AI_NOTICE } from '../legal/content';
import { OFF_TOPIC_MESSAGE, type AdviseRequest, type AdviseResult } from '../model/adviseSchema';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import AskRecipeSheet, { ASK_OFF_TOPIC_MESSAGE, type AskSend } from './AskRecipeSheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The Worker's address and the token: not used here (the tests pass their own call), and kept away from Firebase Auth.
vi.mock('../images/config', () => ({ photoConfig: { workerUrl: 'http://127.0.0.1:8797', cloudName: 'demo' }, idToken: async () => 't' }));

const FAM = 'fM3nQ8zLp2Rt7Wv1Xk4J';
const U_SPOON = 'uSpn7Kq2LmZ0aTq9Xc';
const unit: OptionItem[] = [{ id: U_SPOON, label: 'כף', normLabel: 'כף', order: 1000, systemKey: 'tbsp', archived: false }];
const OPTIONS: OptionLists = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit, aisle: [], meal: [] };
const RECIPE: Recipe = {
  ...EMPTY_CONTENT,
  id: 'rShak5hNc4Ye2UbQ56xT',
  title: 'השקשוקה של דודה מרים',
  fromPerson: 'דודה מרים לוי',
  story: 'דודה מרים מרחוב הנביאים 4 הכינה את זה בכל שישי.',
  servings: 4,
  kashrut: 'parve',
  ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 6, unitId: null, name: 'ביצים', note: '' }, { id: 'i2', qty: 2, unitId: U_SPOON, name: 'שמן זית', note: '' }, { id: 'i3', qty: 1, unitId: null, name: 'פלפל חריף', note: '' }] }],
  steps: [{ id: 's1', text: 'מטגנים בצל ופלפל בשמן זית.', timerSec: null, imageId: null }],
  source: MANUAL_SOURCE,
  createdBy: 'uAlice8f2LmZ0aTq',
  updatedBy: 'uAlice8f2LmZ0aTq',
  version: 2,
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
const OK: AdviseResult = {
  mode: 'ask',
  status: 'ok',
  answer: 'אפשר להחליף בפפריקה חריפה.',
  matches: [],
  ideas: [],
  changes: [{ from: '1 פלפל חריף', to: '1 כפית פפריקה חריפה', why: 'חריפות דומה' }],
  recipe: null,
};

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  document.documentElement.style.overflow = '';
});

function render(send: AskSend, online = true) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<AskRecipeSheet familyId={FAM} recipe={RECIPE} options={OPTIONS} online={online} onClose={() => {}} send={send} />));
}
const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const click = async (el: Element | null) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};
function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

describe('AskRecipeSheet', () => {
  it('"אין לי ___": picking an ingredient from the recipe sends that question with the recipe content only', async () => {
    const send = vi.fn<AskSend>(async () => OK);
    render(send);
    await click(q('[data-testid="ask-suggest-missing"]'));
    const select = q<HTMLSelectElement>('[data-testid="ask-fill"] select');
    expect(Array.from(select?.options ?? []).map((o) => o.value)).toEqual(['ביצים', 'שמן זית', 'פלפל חריף']);
    setValue(select as HTMLSelectElement, 'פלפל חריף');
    await click(q('[data-testid="ask-fill"] button[type="submit"]'));
    expect(send).toHaveBeenCalledTimes(1);
    const req = send.mock.calls[0]?.[0] as AdviseRequest & { mode: 'ask' };
    expect(req.mode).toBe('ask');
    expect(req.familyId).toBe(FAM);
    expect(req.question).toBe('אין לי פלפל חריף, במה להחליף?');
    expect(req.recipe.title).toBe('השקשוקה של דודה מרים');
    expect(req.recipe.groups[0]?.items[1]).toMatchObject({ unit: 'כף', unitId: U_SPOON });
    expect(JSON.stringify(req)).not.toContain('הנביאים');
    expect(JSON.stringify(req)).not.toContain('לוי');
    // The answer and the changes, as text, with the AI notice.
    const answer = q('[data-testid="ask-answer"]');
    expect(answer?.textContent).toContain('אפשר להחליף בפפריקה חריפה.');
    expect(q('[data-testid="ask-changes"]')?.textContent).toContain('1 כפית פפריקה חריפה');
    expect(q('[data-testid="ask-ai-notice"]')?.textContent).toContain(AI_NOTICE);
  });

  it('"גרסה קלה יותר" and "פשט את השלבים" send at once; "מה זה ___?" takes the free word', async () => {
    const send = vi.fn<AskSend>(async () => OK);
    render(send);
    await click(q('[data-testid="ask-suggest-lighter"]'));
    await click(q('[data-testid="ask-suggest-simpler"]'));
    await click(q('[data-testid="ask-suggest-whatIs"]'));
    setValue(q<HTMLInputElement>('[data-testid="ask-fill"] input') as HTMLInputElement, 'זעתר');
    await click(q('[data-testid="ask-fill"] button[type="submit"]'));
    expect(send.mock.calls.map((c) => (c[0] as { question: string }).question)).toEqual([
      'איך מכינים גרסה קלה יותר של המתכון הזה?',
      'אפשר לפשט את השלבים של המתכון הזה?',
      'מה זה זעתר?',
    ]);
    expect(document.querySelectorAll('[data-testid="ask-answer"]')).toHaveLength(3);
  });

  it('a free question is trimmed; an empty one is not sent', async () => {
    const send = vi.fn<AskSend>(async () => OK);
    render(send);
    await click(q('[data-testid="ask-send"]'));
    expect(send).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('כתבו שאלה על המתכון.');
    setValue(q<HTMLTextAreaElement>('textarea') as HTMLTextAreaElement, '  כמה זמן זה נשמר במקרר?  ');
    await click(q('[data-testid="ask-send"]'));
    expect((send.mock.calls[0]?.[0] as { question: string }).question).toBe('כמה זמן זה נשמר במקרר?');
    expect(q<HTMLTextAreaElement>('textarea')?.value).toBe('');
  });

  it('off topic: a clear message of our own, never the model\'s words', async () => {
    render(async () => ({ ...OK, status: 'off_topic', answer: OFF_TOPIC_MESSAGE, changes: [] }));
    await click(q('[data-testid="ask-suggest-lighter"]'));
    expect(q('[data-testid="ask-off-topic"]')?.textContent).toBe(ASK_OFF_TOPIC_MESSAGE);
  });

  it('the daily quota (429): says the day\'s AI is used up', async () => {
    render(async () => {
      throw new ImportError('daily_limit_exceeded', 429, 'x');
    });
    await click(q('[data-testid="ask-suggest-simpler"]'));
    expect(q('[data-testid="ask-error"]')?.textContent).toContain('מכסת ה-AI היומית');
  });

  it('offline: a notice, and nothing can be sent', async () => {
    const send = vi.fn<AskSend>(async () => OK);
    render(send, false);
    expect(q('[data-testid="ask-offline"]')).not.toBeNull();
    expect(q<HTMLButtonElement>('[data-testid="ask-suggest-lighter"]')?.disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-testid="ask-send"]')?.disabled).toBe(true);
    await click(q('[data-testid="ask-send"]'));
    expect(send).not.toHaveBeenCalled();
  });

  it('the answer text is shown as text, never as HTML', async () => {
    render(async () => ({ ...OK, answer: '<img src=x onerror=alert(1)> טקסט' }));
    await click(q('[data-testid="ask-suggest-lighter"]'));
    expect(q('[data-testid="ask-answer"] img')).toBeNull();
    expect(q('[data-testid="ask-answer"]')?.textContent).toContain('<img');
  });
});
