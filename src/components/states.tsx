import { useEffect, useState } from 'react';

// Small page states shared by the shell and the signed-in chunk.

export function Loading() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <h1 className="font-display text-3xl font-bold">טוענים…</h1>
    </div>
  );
}

export function NotFound({ what = 'העמוד' }: { what?: string }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-3xl font-bold">{what} לא נמצא</h1>
      <a href="#/" className="font-semibold text-accent-strong underline">
        חזרה לספר
      </a>
    </div>
  );
}

export function ViewerOnly() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="font-display text-3xl font-bold">אין הרשאת עריכה</h1>
      <p>יש לך הרשאת צפייה בספר הזה. כדי להוסיף או לערוך מתכונים, בקשו ממנהל הספר הרשאת עריכה.</p>
      <a href="#/" className="font-semibold text-accent-strong underline">
        חזרה לספר
      </a>
    </div>
  );
}

/**
 * UX B4: tile-shaped placeholders while a list loads (home, shopping, planner). A busy region for
 * assistive technology, with "טוענים…" announced next to it and the blocks themselves hidden; they pulse
 * unless the person prefers reduced motion.
 */
export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  // A live region announces what is added to it, not what it is mounted with: it starts empty and gets its text a moment later.
  const [announce, setAnnounce] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setAnnounce(true), 100);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <>
      {/* Outside the busy region: assistive technology does not announce changes inside aria-busy. */}
      <p role="status" className="sr-only">
        {announce ? 'טוענים…' : ''}
      </p>
      <div aria-busy="true" data-testid="list-skeleton" className="flex min-w-0 flex-col gap-3">
        <ul aria-hidden="true" className="flex min-w-0 flex-col gap-3 sm:gap-6">
          {Array.from({ length: rows }, (_, i) => (
            <li key={i} className="h-28 min-w-0 animate-pulse rounded-2xl border border-line bg-sunken motion-reduce:animate-none" />
          ))}
        </ul>
      </div>
    </>
  );
}
