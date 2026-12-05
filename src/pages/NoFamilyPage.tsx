import type { User } from 'firebase/auth';
import { Suspense, lazy, useState, type FormEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, Panel, TextField } from '../components/ui';
import { createFamily } from '../families/api';
import { forceNavigate } from '../router';

const BackupPanel = lazy(() => import('../backup/BackupPanel'));

/** Opening a family book: only for addresses in config/app.creators (the rules check it too). */
export function CreateFamilyForm({ user, onCreated }: { user: User; onCreated?: (familyId: string) => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const id = await createFamily(user, name);
      onCreated?.(id);
    } catch (e) {
      setError(dataErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Panel title="פתיחת ספר משפחתי חדש">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextField
          label="שם המשפחה"
          name="familyName"
          required
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
          hint="למשל: משפחת כהן, או הצד של אבא. עד 60 תווים."
        />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
          יצירת הספר
        </Button>
      </form>
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}

/**
 * 1113b item 3: who may open a family book, and who can add someone to that list. The list
 * (config/app.creators) is written only in the Firebase console, so the app's maintainer does it.
 */
export function NotCreatorNotice({ email }: { email: string | null }) {
  return (
    <Notice>
      <span className="flex flex-col gap-2" data-testid="not-creator">
        <span className="font-semibold">פתיחת ספר משפחתי חדש שמורה למי שנמצא/ת ברשימת פותחי הספרים.</span>
        <span>
          את הרשימה מעדכן/ת רק מי שמנהל/ת את האפליקציה (בעל/ת הגישה למסוף Firebase של האתר). כדי להיכנס לרשימה, שלחו לו/לה את הכתובת{' '}
          <bdi className="font-semibold">{email ?? ''}</bdi> ובקשו להוסיף אותה.
        </span>
        <span>בינתיים אפשר להצטרף לספר קיים: מנהל/ת של ספר משפחתי יכול/ה לשלוח לכם קישור הזמנה מ„ניהול המשפחה”.</span>
      </span>
    </Notice>
  );
}

export function NoFamilyPage({ user, canCreate }: { user: User; canCreate: boolean }) {
  return (
    <div className="mx-auto flex w-full max-w-xl min-w-0 flex-col gap-6">
      <h1 className="font-display text-4xl font-black">ברוכים הבאים</h1>
      <p className="text-lg">
        נכנסתם בתור <bdi className="font-semibold">{user.email}</bdi>, אבל עדיין אינכם חברים באף ספר משפחתי.
      </p>
      {canCreate ? (
        <CreateFamilyForm user={user} />
      ) : (
        <Notice>
          הספר פתוח רק בהזמנה. בקשו ממנהל הספר המשפחתי לשלוח לכם קישור הזמנה לכתובת <bdi>{user.email}</bdi>.
        </Notice>
      )}
      {canCreate && (
        <Suspense fallback={<p>טוענים…</p>}>
          <BackupPanel user={user} familyId={null} isOwner={false} canImport />
        </Suspense>
      )}
    </div>
  );
}

/** `#/family/new`: another family book, for creators; everyone else learns who can add them. */
export function NewFamilyPage({ user, canCreate, current }: { user: User; canCreate: boolean; current: string | null }) {
  return (
    <div className="mx-auto flex w-full max-w-xl min-w-0 flex-col gap-6">
      <a href="#/" className="inline-flex min-h-11 w-fit items-center font-semibold text-accent-strong">
        {current ? `חזרה ל${current}` : 'חזרה לספר'}
      </a>
      <h1 className="font-display text-4xl font-black">ספר משפחתי חדש</h1>
      <p>ספר חדש הוא ספר נפרד: עם חברים, מתכונים וקטגוריות משלו. אתם תהיו המנהלים שלו, והספרים האחרים שלכם לא משתנים. אפשר לעבור ביניהם מהכותרת.</p>
      {canCreate ? <CreateFamilyForm user={user} onCreated={() => forceNavigate('#/')} /> : <NotCreatorNotice email={user.email} />}
    </div>
  );
}
