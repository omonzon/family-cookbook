import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Notice, TextField } from '../components/ui';
import { authErrorMessage } from './errors';
import { completeEmailLink, storedSignInEmail } from './service';

/**
 * Completes an email-link sign-in. On the device that asked for the link the email is known;
 * on another device we ask for it again, so a forwarded link can't sign someone in (PLAN.md §4.1).
 */
export function FinishSignIn({ onDone }: { onDone: () => void }) {
  const [known] = useState(storedSignInEmail);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(Boolean(known));
  const started = useRef(false);

  async function finish(address: string) {
    setError(null);
    setBusy(true);
    try {
      await completeEmailLink(address);
      onDone();
    } catch (e) {
      setError(authErrorMessage(e));
      setBusy(false);
    }
  }

  useEffect(() => {
    if (known && !started.current) {
      started.current = true;
      void finish(known);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known]);

  function submit(ev: FormEvent) {
    ev.preventDefault();
    void finish(email);
  }

  return (
    <div className="mx-auto flex w-full max-w-md min-w-0 flex-col gap-6">
      <h1 className="font-display text-4xl font-black">משלימים את הכניסה</h1>
      {known && busy && <p className="text-lg">רק רגע, מחברים אתכם…</p>}
      {!known && (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <p className="text-lg text-ink-muted">
            פתחתם את הקישור במכשיר אחר מזה שבו ביקשתם אותו. כדי לוודא שזה אתם, כתבו שוב את כתובת המייל.
          </p>
          <TextField
            label="כתובת מייל"
            type="email"
            name="email"
            autoComplete="email"
            dir="ltr"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
            כניסה
          </Button>
        </form>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
