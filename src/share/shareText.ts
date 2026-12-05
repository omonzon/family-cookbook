/** WhatsApp's own "send this text" link, used where the browser has no native share sheet. */
export function waMeUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

function wasCancelled(e: unknown): boolean {
  return typeof e === 'object' && e !== null && 'name' in e && (e as { name: unknown }).name === 'AbortError';
}

/** A phone or tablet: touch is the main pointer. Computers with a share menu still get wa.me. */
function isTouchDevice(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * On a phone or tablet, hands a message to the share sheet (WhatsApp is one of its choices, and
 * there is no URL length limit) when the browser has one; on a computer, and as the fallback, opens
 * WhatsApp (web or app) with the text filled in, as the button's name says. Call it straight from
 * the click: both paths need the click's user activation. Closing the share sheet is the person's
 * choice, not a failure, so nothing else opens then.
 */
export async function shareText(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && isTouchDevice()) {
    try {
      const data = { text };
      if (typeof navigator.canShare !== 'function' || navigator.canShare(data)) {
        await navigator.share(data);
        return;
      }
    } catch (e) {
      if (wasCancelled(e)) return;
      // Anything else: fall back to the wa.me link below.
    }
  }
  window.open(waMeUrl(text), '_blank', 'noopener,noreferrer');
}
