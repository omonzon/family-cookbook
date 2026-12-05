import { ExternalLink, Play } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../components/ui';
import type { Platform } from '../model/importSchema';
import { embedUrlFor } from '../model/reelUrl';
import { PLATFORM_LABELS, safeLink, type SourceView } from './sourceView';

// "המקור" (PLAN.md §13ב): creator credit, always visible; the platform's official embed only after
// a click (no third-party scripts on page load); the original text as plain text, never HTML.

function hostOf(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return href;
  }
}

/** "מקור: ‎@savta_cooks" with a link, or the site's host for a website. */
export function SourceCredit({ source }: { source: SourceView }) {
  // A post link must be on its platform (a stored source can be hand-written into Firestore).
  const url = safeLink(source.url, source.platform);
  const authorUrl = safeLink(source.authorUrl, source.platform);
  if (!url && !source.author) return null;
  const who = source.author ? (source.platform && !source.author.startsWith('@') && !source.author.includes(' ') ? `@${source.author}` : source.author) : null;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-testid="source-credit">
      <span className="font-semibold">מקור:</span>
      {who &&
        (authorUrl ? (
          <a href={authorUrl} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-accent-strong underline break-all">
            <bdi dir="ltr">{who}</bdi>
          </a>
        ) : (
          <bdi dir="auto" className="font-semibold break-all">
            {who}
          </bdi>
        ))}
      {url && (
        <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-11 items-center gap-1 text-accent-strong underline">
          {source.platform ? `הפוסט ב-${PLATFORM_LABELS[source.platform]}` : <bdi dir="ltr">{hostOf(url)}</bdi>}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
        </a>
      )}
    </p>
  );
}

/** The official player, loaded only when asked (frame-src lists exactly these hosts). */
export function ClickToLoadEmbed({ url, platform }: { url: string; platform: Platform | null }) {
  const [open, setOpen] = useState(false);
  const embed = embedUrlFor(url);
  if (!embed || !platform) return null;
  if (!open) {
    return (
      <Button onClick={() => setOpen(true)} className="self-start">
        <Play aria-hidden="true" className="size-5 shrink-0" />
        הצגת הסרטון המקורי ({PLATFORM_LABELS[platform]})
      </Button>
    );
  }
  return (
    <div className="w-full max-w-sm min-w-0" data-aspect="9:16">
      <iframe
        src={embed}
        title={`הסרטון המקורי ב-${PLATFORM_LABELS[platform]}`}
        className="aspect-[9/16] w-full rounded-xl border border-line bg-sunken"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
      />
    </div>
  );
}

export function OriginalText({ text, open = false }: { text: string | undefined; open?: boolean }) {
  if (!text) return null;
  return (
    <details className="min-w-0 rounded-xl border border-line bg-sunken p-3" open={open}>
      <summary className="min-h-11 cursor-pointer content-center font-semibold">הטקסט המקורי</summary>
      <p dir="auto" className="mt-2 text-base break-words whitespace-pre-wrap" data-testid="original-text">
        {text}
      </p>
    </details>
  );
}
