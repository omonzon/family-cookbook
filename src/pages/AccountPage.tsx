import type { User } from 'firebase/auth';
import { collection, getDocs } from 'firebase/firestore';
import { ArrowRight, ShieldCheck, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { deleteAccount, isRecentLoginError, reauthWithGoogle } from '../account/deleteAccount';
import { FamilyNotEmptyError, needsRecentLogin, planAccountDeletion, type FamilyAction } from '../account/plan';
import { authErrorMessage, dataErrorMessage, isSilentAuthError } from '../auth/errors';
import { hasGoogle, rememberReturnTo, sendEmailLink } from '../auth/service';
import { Loading } from '../components/states';
import { Button, Notice, Panel, SelectField } from '../components/ui';
import { ROLE_LABELS, type Family, type Member } from '../families/api';
import { db } from '../firebase/db';

// "החשבון שלי" (Phase 7 item 6, PLAN.md §12.9): links to the privacy and accessibility pages, and
// "delete my account" with what happens in each family spelled out before anything is deleted.

const nowDate = () => new Date();

function useOthers(uid: string, owned: readonly string[]): Record<string, Member[]> | null {
  const key = owned.join(',');
  const [state, setState] = useState<{ key: string; data: Record<string, Member[]> } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all(
      key
        .split(',')
        .filter(Boolean)
        .map(async (f) => {
          const snap = await getDocs(collection(db, 'families', f, 'members'));
          return [f, snap.docs.map((d) => ({ ...(d.data() as Omit<Member, 'familyId'>), familyId: f })).filter((m) => m.uid !== uid)] as const;
        }),
    ).then((rows) => live && setState({ key, data: Object.fromEntries(rows) }));
    return () => {
      live = false;
    };
  }, [key, uid]);
  return state && state.key === key ? state.data : null;
}

export function AccountPage({ user, memberships, families }: { user: User; memberships: readonly Member[]; families: readonly Family[] }) {
  const mine = memberships.map((m) => ({ familyId: m.familyId, familyName: families.find((f) => f.id === m.familyId)?.name ?? 'ספר', role: m.role, isCreator: families.find((f) => f.id === m.familyId) ? families.find((f) => f.id === m.familyId)?.ownerUid === user.uid : undefined }));
  const owned = mine.filter((m) => m.role === 'owner').map((m) => m.familyId).sort();
  const others = useOthers(user.uid, owned);
  // The plan is frozen when deleting starts, so live membership changes don't rewrite it midway.
  const [frozen, setFrozen] = useState<FamilyAction[] | null>(null);
  const [handTo, setHandTo] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<Record<string, boolean>>({});
  const [understood, setUnderstood] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [linkSent, setLinkSent] = useState(false);
  const [reauthed, setReauthed] = useState(false);

  if (!others && owned.length) return <Loading />;
  const plan = frozen ?? planAccountDeletion(mine, others ?? {});
  const lastSignIn = user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime) : null;
  const mustReauth = !reauthed && needsRecentLogin(lastSignIn, nowDate());
  const deletions = plan.filter((p) => p.action === 'delete');
  const ready = understood && !mustReauth && deletions.every((p) => confirmDelete[p.familyId]) && step === null;

  async function run() {
    setError(null);
    setFrozen(plan);
    try {
      await deleteAccount(user, plan, handTo, setStep);
    } catch (e) {
      setStep(null);
      if (e instanceof FamilyNotEmptyError) {
        setFrozen(null);
        setError(e.message);
      } else if (isRecentLoginError(e)) {
        setReauthed(false);
        setError('כל המידע שלכם נמחק, אבל כדי למחוק את החשבון עצמו צריך להתחבר שוב. התחברו מחדש ולחצו שוב על המחיקה.');
      } else {
        setError(dataErrorMessage(e));
      }
    }
  }

  async function reauth() {
    setError(null);
    try {
      await reauthWithGoogle(user);
      setReauthed(true);
    } catch (e) {
      if (!isSilentAuthError(e)) setError(authErrorMessage(e));
    }
  }

  async function sendLink() {
    setError(null);
    try {
      rememberReturnTo('#/account');
      await sendEmailLink(user.email ?? '');
      setLinkSent(true);
    } catch (e) {
      setError(authErrorMessage(e));
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6">
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="font-display text-4xl font-black">החשבון שלי</h1>
      <p>
        נכנסתם בתור <bdi className="font-semibold">{user.email}</bdi>.
      </p>
      <nav aria-label="מידע על פרטיות ונגישות" className="flex flex-wrap gap-x-6 gap-y-2">
        <a href="#/privacy" className="inline-flex min-h-11 items-center gap-2 font-semibold text-accent-strong underline">
          <ShieldCheck aria-hidden="true" className="size-5 shrink-0" />
          מדיניות הפרטיות
        </a>
        <a href="#/accessibility" className="inline-flex min-h-11 items-center font-semibold text-accent-strong underline">
          הצהרת נגישות
        </a>
      </nav>

      <Panel title="מחיקת החשבון">
        <p>המחיקה סופית ואי אפשר לבטל אותה. כך היא תתבצע:</p>
        <ul className="flex list-disc flex-col gap-3 ps-6" data-testid="account-plan">
          <li>הרישומים שלכם ב״הכנתי את זה״ (כולל התמונות), התגובות, הדירוגים בכוכבים, המועדפים וההגדרות שלכם יימחקו מכל הספרים.</li>
          {plan.map((p) => (
            <li key={p.familyId} className="min-w-0 break-words">
              <span className="font-semibold">
                <bdi>{p.familyName}</bdi>
              </span>{' '}
              <span className="text-ink-muted">({ROLE_LABELS[p.role]})</span>:{' '}
              {p.action === 'leave' && 'תצאו מהספר. המתכונים שכתבתם נשארים בספר המשפחתי.'}
              {p.action === 'transfer' && (
                <span className="inline-flex min-w-0 flex-col gap-2">
                  <span>הניהול יעבור לבן/בת משפחה אחר/ת, ואז תצאו מהספר. הספר והמתכונים נשארים.</span>
                  <SelectField label={`מי ינהל את ${p.familyName}`} value={handTo[p.familyId] ?? p.to.uid} disabled={step !== null} onChange={(e) => setHandTo({ ...handTo, [p.familyId]: e.target.value })}>
                    {p.candidates.map((c) => (
                      <option key={c.uid} value={c.uid}>
                        {(c.displayName || c.email) + ` (${ROLE_LABELS[c.role]})`}
                      </option>
                    ))}
                  </SelectField>
                </span>
              )}
              {p.action === 'delete' && (
                <span className="inline-flex min-w-0 flex-col gap-2">
                  <span>אין בספר עוד חברים, ולכן הספר כולו יימחק: המתכונים יעברו לסל המחזור ויימחקו לצמיתות עם התמונות, וגם הקטגוריות, התכנון והרשימות. אם תרצו לשמור אותו, הורידו קודם גיבוי בניהול המשפחה.</span>
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-accent"
                      checked={!!confirmDelete[p.familyId]}
                      disabled={step !== null}
                      onChange={(e) => setConfirmDelete({ ...confirmDelete, [p.familyId]: e.target.checked })}
                    />
                    <span>
                      כן, למחוק את <bdi>{p.familyName}</bdi>
                    </span>
                  </label>
                </span>
              )}
            </li>
          ))}
          <li>לבסוף יימחק החשבון עצמו. אפשר להצטרף שוב בעתיד רק בהזמנה חדשה.</li>
        </ul>

        {mustReauth && (
          <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-sunken p-3">
            <p>מטעמי אבטחה, לפני מחיקה צריך להתחבר שוב (התחברתם לפני יותר מחמש דקות).</p>
            <div className="flex flex-wrap gap-2">
              {hasGoogle(user) && <Button onClick={() => void reauth()}>התחברות מחדש עם Google</Button>}
              <Button onClick={() => void sendLink()}>שליחת קישור כניסה למייל</Button>
            </div>
            {linkSent && <Notice tone="success">שלחנו קישור. פתחו אותו במכשיר הזה, ואז חזרו לכאן כדי למחוק.</Notice>}
          </div>
        )}

        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 shrink-0 accent-accent" checked={understood} disabled={step !== null} onChange={(e) => setUnderstood(e.target.checked)} />
          <span>הבנתי שהמחיקה סופית</span>
        </label>
        <Button variant="danger" className="self-start" disabled={!ready} onClick={() => void run()}>
          <UserX aria-hidden="true" className="size-5" />
          מחיקת החשבון לצמיתות
        </Button>
        {step && (
          <p role="status" data-testid="delete-step">
            {step}
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </Panel>
    </div>
  );
}
