import { EMPTY_CONTENT, type RecipeContent } from '../model/recipe';
import { contentFingerprint, type EditorDraft } from './editorDraft';
import { fromForm } from './editorForm';

// UX C2 (Fable review F2): what the editor does with a draft it finds when it opens. Pure but for
// the injected reads, so the decision is testable. The rules:
//  - Content is compared without ids and without blank rows (`contentFingerprint` of the form's
//    content): a trailing empty row, or other generated ids, is not an unsaved change.
//  - A draft that says what the recipe says is not offered. It is REMOVED only when the server is
//    known to hold that content: a save the server has not confirmed may be all the person has.
//  - A new recipe's draft carries the id it was saved under (`pendingId`): if the server has that
//    recipe the draft is done; if the device holds it (in flight) the draft stays, hidden, so that
//    offering it cannot create a duplicate; otherwise it is offered as before.

const contentOfDraft = (d: EditorDraft) => fromForm(d.form).content;

/** Does the draft differ from the recipe it was made for (null: a new recipe, so an empty one)? */
export function draftDiffersFrom(d: EditorDraft, base: RecipeContent | null): boolean {
  return contentFingerprint(contentOfDraft(d)) !== contentFingerprint(base ?? EMPTY_CONTENT);
}

export interface StartupReads {
  familyId: string;
  /** The recipe being edited as the page shows it (possibly an unconfirmed local state); null for a new one. */
  live: RecipeContent | null;
  /** The recipe's id (for `live`) is known to the caller; this reads the SERVER's copy: null = it has none, throws when offline. */
  fetchServer(id: string): Promise<RecipeContent | null>;
  /** Is this recipe in the local cache (a write that is on its way counts)? */
  inLocalCache(id: string): Promise<boolean>;
  /** Removes the stored draft (the caller passes the draft's savedAt to `clearDraftIf`). */
  clear(): void;
  /** The id of the recipe being edited (existing recipes). */
  liveId?: string;
}

/** 'offer' = show the banner; 'hide' = don't. Decided once, when the editor opens. */
export async function decideDraft(d: EditorDraft, r: StartupReads): Promise<'offer' | 'hide'> {
  if (d.pendingId) {
    try {
      if (await r.fetchServer(d.pendingId)) {
        r.clear();
        return 'hide';
      }
    } catch {
      /* offline: fall through to the local cache */
    }
    if (await r.inLocalCache(d.pendingId).catch(() => false)) return 'hide';
    return 'offer';
  }
  const differs = draftDiffersFrom(d, r.live);
  if (r.live && r.liveId) {
    // The page may show an older or an unconfirmed copy: the server's is the one that counts for clearing.
    const server = await r.fetchServer(r.liveId).catch(() => null);
    if (server && contentFingerprint(contentOfDraft(d)) === contentFingerprint(server)) {
      r.clear();
      return 'hide';
    }
  }
  return differs ? 'offer' : 'hide';
}

export interface PendingReads {
  fetchServer(id: string): Promise<RecipeContent | null>;
  inLocalCache(id: string): Promise<boolean>;
  /** Removes that pending draft (the caller passes the draft's savedAt to `clearDraftIf`). */
  clear(slot: string, draft: EditorDraft): void;
}

/**
 * Fable final review M2: the drafts of saves that have started (key `new.<pendingId>`). Each is
 * judged as a new recipe's draft that carries its id: the server has it = removed, the device holds
 * it (in flight) = kept and hidden, it is nowhere (refused, never sent) = a candidate to offer.
 * Returns the most recent candidate, or null.
 */
export async function pickPendingOffer(pending: { slot: string; draft: EditorDraft }[], r: PendingReads): Promise<{ slot: string; draft: EditorDraft } | null> {
  let best: { slot: string; draft: EditorDraft } | null = null;
  for (const p of pending) {
    const verdict = await decideDraft(p.draft, {
      familyId: '',
      live: null,
      fetchServer: r.fetchServer,
      inLocalCache: r.inLocalCache,
      clear: () => r.clear(p.slot, p.draft),
    });
    if (verdict === 'offer' && (!best || p.draft.savedAt > best.draft.savedAt)) best = p;
  }
  return best;
}
