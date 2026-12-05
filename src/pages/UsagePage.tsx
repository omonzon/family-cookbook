import { ArrowRight, ExternalLink, TriangleAlert } from 'lucide-react';
import { dataErrorMessage } from '../auth/errors';
import { Notice, Panel } from '../components/ui';
import { useMembers } from '../families/hooks';
import { FIREBASE_CONFIGS } from '../firebase/config';
import { firebaseEnv } from '../firebase/app';
import type { Recipe } from '../model/recipe';
import { FREE_LIMITS, WARN_AT, aiUsesToday, estimateUsage, recipesImportedOn, type Meter } from '../usage/estimate';

// "שימוש ומכסות" for owners (Phase 7 item 7, PLAN.md §10). Estimates from what the app can see,
// a warning at 70% of the known free limits, and links to the real dashboards.

const nf = new Intl.NumberFormat('he-IL');
function size(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toLocaleString('he-IL', { maximumFractionDigits: 1 })} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toLocaleString('he-IL', { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3)).toLocaleString('he-IL')} KB`;
}
const show = (m: Meter, v: number) => (m.unit === 'bytes' ? size(v) : nf.format(v));
const today = () => new Date();
function deviceUses(now: Date): number {
  try {
    return aiUsesToday(localStorage, now);
  } catch {
    return 0;
  }
}

function MeterRow({ m }: { m: Meter }) {
  const pct = Math.min(100, Math.round(m.share * 100));
  return (
    <li className="flex min-w-0 flex-col gap-1" data-testid={`meter-${m.id}`}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-semibold">{m.label}</span>
        <span>
          <bdi>{show(m, m.value)}</bdi> מתוך <bdi>{show(m, m.limit)}</bdi> ({pct}%)
        </span>
      </div>
      <meter className="h-3 w-full" min={0} max={100} low={WARN_AT * 100} high={90} optimum={0} value={pct} aria-label={`${m.label}: ${pct}% מהמכסה החינמית`} />
      {m.warn && (
        <p className="flex items-center gap-2 font-semibold text-danger" role="status">
          <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
          עברתם 70% מהמכסה החינמית.
        </p>
      )}
    </li>
  );
}

export function UsagePage({ familyId, recipes }: { familyId: string; recipes: readonly Recipe[] }) {
  const members = useMembers(familyId);
  const now = today();
  const device = deviceUses(now);
  const imports = recipesImportedOn(recipes, now);
  const u = estimateUsage({ recipes, members: members.status === 'ready' ? members.data.length : 0, aiToday: Math.max(device, imports) });
  const projectId = FIREBASE_CONFIGS[firebaseEnv].projectId ?? '';
  const warned = u.meters.some((m) => m.warn);
  const link = 'inline-flex min-h-11 items-center gap-2 font-semibold text-accent-strong underline';

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6">
      <a href="#/family" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לניהול המשפחה
      </a>
      <h1 className="font-display text-4xl font-black">שימוש ומכסות</h1>
      {warned && <Notice tone="error">אחד השירותים מתקרב למכסה החינמית. כדאי לבדוק את הלוח של השירות.</Notice>}
      {members.status === 'error' && <Notice tone="error">{dataErrorMessage(members.error)}</Notice>}

      <Panel title="בספר">
        <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-6 gap-y-1" data-testid="usage-counts">
          <dt className="font-semibold">מתכונים</dt>
          <dd>{nf.format(u.recipes)}{u.inTrash ? ` (ועוד ${nf.format(u.inTrash)} בסל המחזור)` : ''}</dd>
          <dt className="font-semibold">תמונות במתכונים</dt>
          <dd>{nf.format(u.photos)}</dd>
          <dt className="font-semibold">בני משפחה</dt>
          <dd>{members.status === 'ready' ? nf.format(u.members) : '…'}</dd>
        </dl>
      </Panel>

      <Panel title="הערכה מול המכסות החינמיות">
        <ul className="flex min-w-0 flex-col gap-5">
          {u.meters.map((m) => (
            <MeterRow key={m.id} m={m} />
          ))}
        </ul>
        <div className="flex flex-col gap-2 text-sm text-ink-muted">
          <p>אלה הערכות: האתר רץ בתוכנית החינמית, שבה אין לאפליקציה גישה לנתוני השימוש עצמם.</p>
          <p>
            נפח הנתונים מחושב מגודל המתכונים; נפח התמונות לפי כ-350KB לתמונה (תמונות ״הכנתי את זה״ לא נספרות כאן). שימושי AI היום: הגבוה מבין הקריאות מהמכשיר הזה ({nf.format(device)}) ומספר המתכונים שיובאו היום בכל המשפחה ({nf.format(imports)}). המכסה היומית של Gemini ({nf.format(FREE_LIMITS.geminiRequestsPerDay)}) היא הנחה ומשתנה אצל Google.
          </p>
          <p>
            עוד מגבלות של התוכנית החינמית: {nf.format(FREE_LIMITS.firestoreReadsPerDay)} קריאות ו-{nf.format(FREE_LIMITS.firestoreWritesPerDay)} כתיבות ביום ב-Firestore, ו-{FREE_LIMITS.emailLinksPerDay} מיילי כניסה ביום לכל האתר (לכן עדיף להתחבר עם Google).
          </p>
        </div>
      </Panel>

      <Panel title="המספרים האמיתיים">
        <a href={`https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/usage`} target="_blank" rel="noopener noreferrer" className={link}>
          לוח השימוש של Firebase
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">(נפתח בחלון חדש)</span>
        </a>
        <a href="https://console.cloudinary.com/" target="_blank" rel="noopener noreferrer" className={link}>
          לוח הבקרה של Cloudinary
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">(נפתח בחלון חדש)</span>
        </a>
        <a href="https://aistudio.google.com/" target="_blank" rel="noopener noreferrer" className={link}>
          השימוש ב-Gemini (Google AI Studio)
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">(נפתח בחלון חדש)</span>
        </a>
      </Panel>
    </div>
  );
}
