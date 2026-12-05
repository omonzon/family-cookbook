import type { User } from 'firebase/auth';
import { useEffect, useState, type FormEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { SignInPage } from '../auth/SignInPage';
import { rememberReturnTo, signOut, takeReturnTo } from '../auth/service';
import { Button, Notice, TextField } from '../components/ui';
import { readBookInvite, redeemBookInvite, type BookInvite } from '../families/api';

type State = { kind: 'loading' } | { kind: 'ready'; invite: BookInvite } | { kind: 'unavailable' } | { kind: 'opened'; name: string };

/** The link a manager sends: "open a book of your own". The person becomes the manager of a NEW book. */
export function BookInvitePage({ user, inviteId }: { user: User | null; inviteId: string }) {
  const [state, setState] = useState<{ key: string; s: State }>({ key: '', s: { kind: 'loading' } });
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = `${user?.uid ?? ''}/${inviteId}`;

  useEffect(() => {
    if (!user) {
      rememberReturnTo(`#/book-invite/${inviteId}`);
      return;
    }
    // Signed in and here: the sign-in round trip is over. Left behind, the address sends every visit
    // to the home page (the "לספר" link too) back to this invite, which once used reads "not available".
    takeReturnTo();
    let cancelled = false;
    // The rules let only the invited (verified) address and the inviter read it, so "not readable" covers a wrong address too.
    readBookInvite(inviteId)
      .then((inv) => {
        if (cancelled) return;
        const valid = inv && !inv.usedBy && inv.expiresAt.toMillis() > Date.now();
        setState({ key, s: valid ? { kind: 'ready', invite: inv } : { kind: 'unavailable' } });
      })
      .catch(() => !cancelled && setState({ key, s: { kind: 'unavailable' } }));
    return () => {
      cancelled = true;
    };
  }, [user, inviteId, key]);

  if (!user) {
    return <SignInPage intro="קיבלתם הזמנה לפתוח ספר מתכונים משפחתי משלכם. היכנסו עם כתובת המייל שאליה נשלחה ההזמנה." />;
  }

  const s: State = state.key === key ? state.s : { kind: 'loading' };

  async function open(ev: FormEvent, invite: BookInvite) {
    ev.preventDefault();
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      await redeemBookInvite(user, invite, name);
      setState({ key, s: { kind: 'opened', name: name.trim() } });
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl min-w-0 flex-col gap-6">
      <h1 className="font-display text-4xl font-black">פתיחת ספר משפחתי משלכם</h1>
      {s.kind === 'loading' && <p className="text-lg">בודקים את ההזמנה…</p>}
      {s.kind === 'ready' && (
        <form onSubmit={(ev) => void open(ev, s.invite)} className="flex min-w-0 flex-col gap-4">
          <p className="text-lg">הוזמנתם לפתוח ספר מתכונים משפחתי חדש. אתם תהיו המנהלים/ות שלו, ומי שהזמין/ה אתכם לא יהיה/תהיה חבר/ה בו.</p>
          <TextField
            label="שם המשפחה"
            name="familyName"
            required
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            hint="למשל: משפחת כהן, או הצד של אבא. עד 60 תווים."
          />
          <Button type="submit" variant="primary" disabled={busy || !name.trim()} className="self-start">
            פתיחת הספר
          </Button>
        </form>
      )}
      {s.kind === 'opened' && (
        <Notice tone="success">
          <p>
            הספר <span className="font-semibold">{s.name}</span> נפתח, ואתם המנהלים/ות שלו.{' '}
            <a href="#/" className="font-semibold text-accent-strong underline">
              לספר
            </a>
          </p>
        </Notice>
      )}
      {s.kind === 'unavailable' && (
        <>
          <Notice tone="error">
            ההזמנה לא זמינה: ייתכן שפג תוקפה, שכבר השתמשו בה, שבוטלה, או שהיא נשלחה לכתובת אחרת. נכנסתם בתור{' '}
            <bdi className="font-semibold">{user.email}</bdi>.
          </Notice>
          <Button onClick={() => void signOut()} className="self-start">
            התנתקות וכניסה עם מייל אחר
          </Button>
        </>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
