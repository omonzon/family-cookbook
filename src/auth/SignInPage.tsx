import { Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button, Notice, TextField } from '../components/ui';
import { authErrorMessage, isSilentAuthError } from './errors';
import { sendEmailLink, signInWithGoogle } from './service';

function GoogleMark() {
  // Google "G" mark in its brand colours, required by Google's sign-in branding guidelines.
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5 shrink-0">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function SignInPage({ intro }: { intro?: string }) {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set by "delete my account" (src/account/deleteAccount.ts) just before the Auth user is deleted.
  const [accountDeleted] = useState(() => {
    try {
      const v = sessionStorage.getItem('cookbook.accountDeleted') === '1';
      sessionStorage.removeItem('cookbook.accountDeleted');
      return v;
    } catch {
      return false;
    }
  });

  async function google() {
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      if (!isSilentAuthError(e)) setError(authErrorMessage(e));
    }
  }

  async function sendLink(ev: FormEvent) {
    ev.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await sendEmailLink(email);
      setSentTo(email.trim());
    } catch (e) {
      setError(authErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-md min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-4xl font-black">כניסה לספר המתכונים</h1>
        <p className="text-lg text-ink-muted">{intro ?? 'הספר פתוח רק לבני המשפחה שהוזמנו.'}</p>
      </div>
      {accountDeleted && <Notice tone="success">החשבון והמידע שלכם נמחקו.</Notice>}

      <Button variant="secondary" onClick={google} className="w-full">
        <GoogleMark />
        המשך עם Google
      </Button>

      <div className="flex items-center gap-3 text-ink-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        או
        <span className="h-px flex-1 bg-line" />
      </div>

      {sentTo ? (
        <Notice tone="success">
          <p className="font-semibold">שלחנו קישור כניסה אל <bdi>{sentTo}</bdi>.</p>
          <p>פתחו את המייל במכשיר הזה ולחצו על הקישור. הוא תקף לזמן קצר ולשימוש אחד.</p>
        </Notice>
      ) : (
        <form onSubmit={sendLink} className="flex flex-col gap-4" noValidate>
          <TextField
            label="כתובת מייל"
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            dir="ltr"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            hint="נשלח אליכם קישור כניסה חד-פעמי, בלי סיסמה."
          />
          <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
            <Mail aria-hidden="true" className="size-5 shrink-0" />
            שלחו לי קישור כניסה
          </Button>
        </form>
      )}

      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
