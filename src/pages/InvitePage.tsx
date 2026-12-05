import type { User } from 'firebase/auth';
import { useEffect, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { SignInPage } from '../auth/SignInPage';
import { rememberReturnTo, signOut, takeReturnTo } from '../auth/service';
import { Button, Notice } from '../components/ui';
import { ROLE_LABELS, acceptInvite, readInvite, type Invite } from '../families/api';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; invite: Invite }
  | { kind: 'unavailable' }
  | { kind: 'alreadyMember' }
  | { kind: 'joined'; familyName: string };

export function InvitePage({
  user,
  familyId,
  inviteId,
  memberOf,
  onJoined,
}: {
  user: User | null;
  familyId: string;
  inviteId: string;
  memberOf: (familyId: string) => boolean;
  onJoined?: (familyId: string) => void;
}) {
  const [state, setState] = useState<{ key: string; s: State }>({ key: '', s: { kind: 'loading' } });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = `${user?.uid ?? ''}/${familyId}/${inviteId}`;
  const already = user ? memberOf(familyId) : false;

  useEffect(() => {
    if (!user) {
      rememberReturnTo(`#/invite/${familyId}/${inviteId}`);
      return;
    }
    takeReturnTo();
    if (already) return;
    let cancelled = false;
    // The rules let the invited email or anyone holding an open family invite token (email == '') read the invite.
    // Every invite, an open WhatsApp link too, waits for the person to confirm: nothing joins on its own.
    readInvite(familyId, inviteId)
      .then((inv) => {
        if (cancelled) return;
        const isOpen = inv?.email === '';
        // An open link only makes viewers (the Rules); one made as editor before that no longer works.
        const valid = Boolean(inv && (isOpen ? inv.role === 'viewer' : !inv.usedBy) && inv.expiresAt.toMillis() > Date.now());
        setState({ key, s: valid && inv ? { kind: 'ready', invite: inv } : { kind: 'unavailable' } });
      })
      .catch(() => !cancelled && setState({ key, s: { kind: 'unavailable' } }));
    return () => {
      cancelled = true;
    };
  }, [user, familyId, inviteId, key, already]);

  if (!user) {
    return <SignInPage intro="קיבלתם הזמנה לספר מתכונים משפחתי. היכנסו עם חשבון ה-Google שלכם (או עם כתובת המייל שהוזמנה) כדי להצטרף לספר." />;
  }

  const s: State = already && state.s.kind !== 'joined' ? { kind: 'alreadyMember' } : state.key === key ? state.s : { kind: 'loading' };

  async function join(invite: Invite) {
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      await acceptInvite(user, familyId, invite);
      onJoined?.(familyId);
      setState({ key, s: { kind: 'joined', familyName: invite.familyName } });
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl min-w-0 flex-col gap-6">
      <h1 className="font-display text-4xl font-black">הזמנה לספר משפחתי</h1>
      {s.kind === 'loading' && <p className="text-lg">בודקים את ההזמנה…</p>}
      {s.kind === 'ready' && (
        <>
          <p className="text-lg">
            להצטרף לספר <bdi className="font-semibold">{s.invite.familyName}</bdi> בתור{' '}
            <span className="font-semibold">{ROLE_LABELS[s.invite.role]}</span>?
          </p>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Button variant="primary" disabled={busy} onClick={() => join(s.invite)}>
              הצטרפות לספר
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                window.location.hash = '#/';
              }}
            >
              ביטול
            </Button>
          </div>
        </>
      )}
      {s.kind === 'joined' && (
        <Notice tone="success">
          <p>
            הצטרפתם אל <span className="font-semibold">{s.familyName}</span>.{' '}
            <a href="#/" className="font-semibold text-accent-strong underline">
              לספר
            </a>
          </p>
        </Notice>
      )}
      {s.kind === 'alreadyMember' && (
        <Notice>
          אתם כבר חברים בספר הזה.{' '}
          <a href="#/" className="font-semibold text-accent-strong underline">
            לספר
          </a>
        </Notice>
      )}
      {s.kind === 'unavailable' && (
        <>
          <Notice tone="error">
            ההזמנה לא זמינה: ייתכן שפג תוקפה, שכבר השתמשו בה, או שהיא נשלחה לכתובת אחרת. נכנסתם בתור{' '}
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
