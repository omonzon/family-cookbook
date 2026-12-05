import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Route } from '../router';
import { expectBookSwitch, useLeavePageOfOldBook } from './bookSwitch';

// v0.17.1 leaves a page of the old book when the open book changes. A restore into a new book
// (ייבוא לספר חדש, on #/family) switches the book itself and must stay to show "הספר שוחזר."
// (e2e/phase7.spec.ts backup test). Generated (Firestore-style) ids, as the app stores them.

const OLD_BOOK = 'Xq7Lm2Rt9VbN4kPz8sWe';
const RESTORED_BOOK = 'aF3hJ6uY1cD5gK0oQ2iT';
const OTHER_BOOK = 'pZ9xC4vB7nM1lK3jH5gF';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ familyId, route }: { familyId: string | null; route: Route['name'] }) {
  useLeavePageOfOldBook(familyId, route);
  return null;
}

let root: Root;
let host: HTMLElement;
const render = (familyId: string | null, route: Route['name']) => act(() => root.render(createElement(Probe, { familyId, route })));

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  window.scrollTo = () => {};
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.location.hash = '';
});

describe('useLeavePageOfOldBook', () => {
  it('leaves a recipe of the old book for home when the book changes elsewhere', () => {
    window.location.hash = '#/recipe/rChaminP7E2E00000001';
    render(OLD_BOOK, 'recipe');
    render(OTHER_BOOK, 'recipe');
    expect(window.location.hash).toBe('#/');
  });

  it('stays on family settings when the restore there switched to the restored book', () => {
    window.location.hash = '#/family';
    render(OLD_BOOK, 'family');
    expectBookSwitch(RESTORED_BOOK);
    render(RESTORED_BOOK, 'family');
    expect(window.location.hash).toBe('#/family');
  });

  it('still leaves when the book changes to a different book than the one expected', () => {
    window.location.hash = '#/family';
    render(OLD_BOOK, 'family');
    expectBookSwitch(RESTORED_BOOK);
    render(OTHER_BOOK, 'family');
    expect(window.location.hash).toBe('#/');
  });

  it('an expected switch is used once: a later change to the restored book from elsewhere leaves again', () => {
    window.location.hash = '#/family';
    render(OLD_BOOK, 'family');
    expectBookSwitch(RESTORED_BOOK);
    render(RESTORED_BOOK, 'family');
    render(OLD_BOOK, 'family');
    expect(window.location.hash).toBe('#/');
    window.location.hash = '#/planner';
    render(RESTORED_BOOK, 'planner');
    expect(window.location.hash).toBe('#/');
  });

  it('the first book that loads is not a change, and invite pages are never left', () => {
    window.location.hash = '#/family';
    render(null, 'family');
    render(OLD_BOOK, 'family');
    expect(window.location.hash).toBe('#/family');
    window.location.hash = '#/invite/aF3hJ6uY1cD5gK0oQ2iT/inv8Hq2Lm4Rt6VbN0kPz';
    render(RESTORED_BOOK, 'invite');
    expect(window.location.hash).toBe('#/invite/aF3hJ6uY1cD5gK0oQ2iT/inv8Hq2Lm4Rt6VbN0kPz');
  });
});
