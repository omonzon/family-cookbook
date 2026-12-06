/** "6.12.2026" (Israel time) for the file's `updated`, or '' when it is not a date. */
export function formatUpdated(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t).toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', year: 'numeric' });
}

/** The oldest of several ISO dates, so the note never claims to be fresher than its oldest price. */
export function oldestUpdated(dates: readonly string[]): string | null {
  const ok = dates.filter((d) => Number.isFinite(Date.parse(d)));
  if (ok.length === 0) return null;
  return ok.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
}
