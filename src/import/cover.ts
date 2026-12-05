// IMPORT_PLAN G4/G5: which main photo an import offers for a recipe. Pure; the work itself (fetching,
// cropping, taking a video frame, uploading) lives in coverUpload.ts and the modules it is given.

export type CoverDecision = 'none' | 'url' | 'crop' | 'frame' | 'removed';

export interface CoverInputs {
  /** The page's or post's own photo (`source.imageUrl`, a link the Worker fetches). */
  imageUrl: string | null;
  /** The AI found the finished dish inside one of the photos or PDF pages that were sent. */
  hasBox: boolean;
  /** The person's own video is at hand: a frame of it can be taken. */
  hasFrame: boolean;
  /** The person pressed "הסרה" on the card. */
  removed: boolean;
}

/**
 * Where the cover comes from. A box wins (the photo is in the very pages that were read, at full
 * resolution), then the page's or post's own picture, then a frame of the person's video. When the
 * person removed the card the answer is "removed" (but only if there was something to remove), and
 * "none" when there is nothing: the editor's own photo field stays the way to add one.
 */
export function coverDecision(i: CoverInputs): CoverDecision {
  const link = i.imageUrl !== null && i.imageUrl.startsWith('https://');
  const any = i.hasBox || link || i.hasFrame;
  if (!any) return 'none';
  if (i.removed) return 'removed';
  if (i.hasBox) return 'crop';
  if (link) return 'url';
  return 'frame';
}
