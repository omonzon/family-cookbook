import type { RecipeLayout } from '../../model/layout';

// Undo / redo for the page editor: a plain reducer over immutable layouts.

const MAX_STEPS = 100;

export interface History {
  past: RecipeLayout[];
  present: RecipeLayout;
  future: RecipeLayout[];
}

export type HistoryAction = { type: 'set'; layout: RecipeLayout } | { type: 'undo' } | { type: 'redo' } | { type: 'reset'; layout: RecipeLayout };

export const initHistory = (layout: RecipeLayout): History => ({ past: [], present: layout, future: [] });

export function historyReducer(h: History, a: HistoryAction): History {
  switch (a.type) {
    case 'set':
      if (a.layout === h.present || JSON.stringify(a.layout) === JSON.stringify(h.present)) return h;
      return { past: [...h.past, h.present].slice(-MAX_STEPS), present: a.layout, future: [] };
    case 'undo': {
      const prev = h.past[h.past.length - 1];
      if (!prev) return h;
      return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
    }
    case 'redo': {
      const [next, ...rest] = h.future;
      if (!next) return h;
      return { past: [...h.past, h.present], present: next, future: rest };
    }
    case 'reset':
      return initHistory(a.layout);
  }
}
