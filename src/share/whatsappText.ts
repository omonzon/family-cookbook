/**
 * Helpers for the WhatsApp share messages (recipe, shopping list, weekly plan):
 * - plainForWhatsApp: user-written text must not turn into WhatsApp formatting.
 * - capShareText: one message is cut to about SHARE_MAX_CHARS (a long wa.me link gets cut by
 *   WhatsApp or the browser), at a line boundary, with a pointer to the rest on the site.
 */

/** Cap for a share message, in UTF-16 units (what String.length counts). */
export const SHARE_MAX_CHARS = 1500;

/** The last-but-one line of a message that was cut; the item's link follows on the next line. */
export const CONTINUE_LABEL = '…ההמשך באתר:';

// WhatsApp formats *bold*, _italic_, ~strike~ and `mono` and has no escape character. Each marker
// becomes a look-alike (same length, so a line keeps its shape) that WhatsApp does not parse.
const LOOKALIKE: Record<string, string> = {
  '*': '∗', // ∗ asterisk operator
  _: 'ˍ', // ˍ modifier letter low macron
  '~': '∼', // ∼ tilde operator
  '`': 'ˋ', // ˋ modifier letter grave accent
};

const URL_IN_TEXT = /(https?:\/\/\S+)/g;

/**
 * Text a person typed (title, name, note, step) made safe to sit inside the app's own bold and
 * italic markers. Links stay as they are: an underscore in a URL is not formatting, and
 * changing it would break the link.
 */
export function plainForWhatsApp(text: string): string {
  return text
    .split(URL_IN_TEXT)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/[*_~`]/g, (c) => LOOKALIKE[c] ?? c)))
    .join('');
}

function splitGraphemes(s: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter('he', { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  }
  return Array.from(s); // code points: still never splits a surrogate pair
}

/** The longest start of `s` that is at most `max` UTF-16 units and ends between whole characters. */
function cutAtCharacter(s: string, max: number): string {
  let out = '';
  for (const g of splitGraphemes(s)) {
    if (out.length + g.length > max) break;
    out += g;
  }
  return out;
}

// What the message formats put on a line of their own and expect something under: "*מצרכים:*",
// "*יום ראשון (…):*", an aisle heading, an italic group title.
const DANGLING_HEADING = /^(?:\*[^*]+:\*|_[^_]+_)$/;

export interface CapOptions {
  /** The item's link; the cut message ends with it. Without one it ends with an ellipsis. */
  url?: string;
  /** Default SHARE_MAX_CHARS. */
  max?: number;
  /** A closing line (a disclaimer) that goes before the continue line when `tailWhen` accepts the kept text. */
  tail?: string;
  tailWhen?: (kept: string) => boolean;
  /** Cut even when `text` itself fits: the caller knows something it will add after it does not. */
  forceCut?: boolean;
}

/**
 * Text up to the limit is returned as is. Longer text is cut at a line boundary (never in the
 * middle of a character or emoji), never ends on a blank line or a heading with nothing under
 * it, and ends with "…ההמשך באתר:" and the link. A single line longer than the limit is cut
 * inside the line, with an ellipsis. The result is never longer than the limit.
 */
export function capShareText(text: string, opts: CapOptions = {}): string {
  const max = opts.max ?? SHARE_MAX_CHARS;
  if (text.length <= max && !opts.forceCut) return text;

  const footer = opts.url ? `${CONTINUE_LABEL}\n${opts.url}` : '…';
  const tail = opts.tail ?? '';
  // Room for the body: everything minus "\n\n" + footer, and "\n\n" + tail when there is one.
  const budget = Math.max(0, max - footer.length - 2 - (tail ? tail.length + 2 : 0));

  const lines = text.split('\n');
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const add = line.length + (kept.length ? 1 : 0);
    if (used + add > budget) break;
    kept.push(line);
    used += add;
  }
  while (kept.length > 0) {
    const last = kept[kept.length - 1] ?? '';
    if (last.trim() === '' || DANGLING_HEADING.test(last.trim())) kept.pop();
    else break;
  }

  let body: string;
  if (kept.length > 0) {
    body = kept.join('\n');
  } else {
    // Nothing whole fits (one enormous first line): cut inside it.
    body = cutAtCharacter(lines[0] ?? '', Math.max(0, budget - 1)).trimEnd() + '…';
  }

  const parts = [body];
  if (tail && (opts.tailWhen ? opts.tailWhen(body) : true)) parts.push(tail);
  parts.push(footer);
  return parts.join('\n\n');
}
