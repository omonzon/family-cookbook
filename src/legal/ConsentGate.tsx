import { LogOut, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import { signOut } from '../auth/service';
import { Button, Notice } from '../components/ui';
import { acceptLegal } from '../prefs/profile';
import { LEGAL, LEGAL_LINKS, LEGAL_VERSION } from './content';

// Phase 8a item 3 (PLAN.md §13ג): shown after sign-in until this person has accepted the current
// LEGAL_VERSION, before anything else: before creating a family and before an invite can be
// accepted (the invite route waits behind it). "Not now" signs out. The acceptance is stored as
// users/{uid}.legal = {version, acceptedAt: server time}; the rules refuse a client clock.

export function ConsentGate({ uid, previousVersion }: { uid: string; previousVersion: string | null | undefined }) {
  const [agreed, setAgreed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const boxId = useId();
  const updated = Boolean(previousVersion);

  async function accept() {
    if (!agreed) return;
    setSaving(true);
    setError(false);
    try {
      await acceptLegal(uid, LEGAL_VERSION);
    } catch {
      setError(true);
      setSaving(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-2xl min-w-0 flex-col gap-5 rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6" data-consent-gate aria-labelledby="consent-h">
      <h1 id="consent-h" className="flex items-center gap-3 font-display text-3xl font-black break-words">
        <ShieldCheck aria-hidden="true" className="size-8 shrink-0 text-accent-strong" />
        {updated ? 'התנאים עודכנו' : 'לפני שמתחילים'}
      </h1>
      {updated && <p>מאז הפעם הקודמת עדכנו את תנאי השימוש או את מדיניות הפרטיות. כדי להמשיך צריך לאשר אותם שוב.</p>}
      <p>
        בקצרה: הספר פרטי למשפחה שהזמינה אתכם. אנחנו שומרים את המתכונים והחשבון כדי שהספר יעבוד, לא מוכרים מידע ולא מציגים פרסומות. הבינה המלאכותית
        (בייבוא וביועץ) רק מציעה ועלולה לטעות, ושום דבר לא נשמר בלי שאדם אישר. אפשר למחוק את החשבון בכל עת.
      </p>
      <nav aria-label="המסמכים לקריאה">
        <ul className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
          {LEGAL_LINKS.map((id) => (
            <li key={id}>
              <a href={LEGAL[id].path} className="inline-flex min-h-11 items-center font-semibold text-accent-strong underline">
                {LEGAL[id].title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 items-start gap-3 rounded-xl border border-line bg-sunken p-3">
        <input id={boxId} type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1 size-6 shrink-0 accent-[var(--color-accent)]" />
        <label htmlFor={boxId} className="min-w-0 cursor-pointer">
          קראתי ואני מסכים/ה לתנאי השימוש ולמדיניות הפרטיות, ואני בן/בת 16 ומעלה.
        </label>
      </div>
      {error && <Notice tone="error">השמירה לא הצליחה. בדקו את החיבור לרשת ונסו שוב.</Notice>}
      <div className="flex min-w-0 flex-wrap gap-3">
        <Button variant="primary" onClick={() => void accept()} disabled={!agreed || saving}>
          {saving ? 'שומרים…' : 'אישור והמשך'}
        </Button>
        <Button
          onClick={() => {
            void signOut().then(() => {
              window.location.hash = '#/';
            });
          }}
        >
          <LogOut aria-hidden="true" className="size-5 shrink-0" />
          לא עכשיו (התנתקות)
        </Button>
      </div>
    </section>
  );
}
