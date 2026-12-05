import { Inbox, Plus, UserPlus, Users } from 'lucide-react';
import type { Family, Role } from './api';
import { ROLE_LABELS } from './api';

// 1113b item 3: the family menu. The button sits in the header row; its panel opens below the
// row (like the settings panel), so nothing floats over the page at 360px. It makes the two
// family actions obvious: inviting someone to the open book (owners), and opening a new book
// (creators; everyone else is told who can add them).

export function FamilyMenuButton({ open, onToggle, panelId, badge = 0 }: { open: boolean; onToggle: () => void; panelId: string; /** Item 6: recipes from other families waiting for me. */ badge?: number }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      className="flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-base font-semibold text-ink hover:border-accent aria-expanded:border-accent aria-expanded:bg-sunken"
    >
      <Users aria-hidden="true" className="size-5 shrink-0" />
      משפחה
      {badge > 0 && (
        <span className="inline-grid min-w-6 place-items-center rounded-full bg-accent px-1.5 text-sm font-bold text-on-accent" data-testid="transfers-badge">
          {badge}
          <span className="sr-only"> משלוחי מתכונים ממתינים</span>
        </span>
      )}
    </button>
  );
}

const LINK = 'inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-5 font-semibold text-ink no-underline hover:border-accent';

export function FamilyMenuPanel({
  panelId,
  family,
  role,
  familyCount,
  canCreate,
  onClose,
  transfers = null,
}: {
  panelId: string;
  family: Family | null;
  role: Role | null;
  familyCount: number;
  canCreate: boolean;
  onClose: () => void;
  /** Item 6: recipes from other families waiting for me, and how to open them. */
  transfers?: { count: number; onOpen: () => void } | null;
}) {
  return (
    <section id={panelId} aria-label="המשפחה" className="border-t border-line bg-sunken" data-testid="family-menu">
      <div className="mx-auto flex max-w-6xl flex-wrap gap-x-10 gap-y-6 px-4 py-4">
        {transfers && transfers.count > 0 && (
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-semibold text-ink-muted">מתכונים ממשפחות אחרות</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                transfers.onOpen();
              }}
              className={LINK}
            >
              <Inbox aria-hidden="true" className="size-5 shrink-0" />
              <span className="min-w-0 break-words">{transfers.count === 1 ? 'משלוח אחד ממתין' : `${transfers.count} משלוחים ממתינים`}</span>
            </button>
          </div>
        )}
        {family && (
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-semibold text-ink-muted">הספר הפתוח</p>
            <p className="min-w-0 font-semibold break-words">
              <bdi>{family.name}</bdi>
              {role && <span className="font-normal text-ink-muted"> · {ROLE_LABELS[role]}</span>}
            </p>
            {familyCount > 1 && <p className="text-sm text-ink-muted">יש לכם {familyCount} ספרים. מעבר ביניהם ב„ספר משפחתי” שבכותרת.</p>}
          </div>
        )}
        {family && (
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-semibold text-ink-muted">הזמנת בן/בת משפחה</p>
            {role === 'owner' ? (
              <a href="#/family" onClick={onClose} className={LINK}>
                <UserPlus aria-hidden="true" className="size-5 shrink-0" />
                {/* One text box: a bare text node beside a <bdi> is two flex items, with the link's gap between them. */}
                <span className="min-w-0 break-words">
                  הזמנה לספר <bdi>{family.name}</bdi>
                </span>
              </a>
            ) : (
              <p className="max-w-prose min-w-0 break-words">רק מנהל/ת הספר יכול/ה להזמין אליו. בקשו ממנו/ממנה לשלוח הזמנה.</p>
            )}
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm font-semibold text-ink-muted">ספר משפחתי נוסף</p>
          <a href="#/family/new" onClick={onClose} className={LINK}>
            <Plus aria-hidden="true" className="size-5 shrink-0" />
            פתיחת ספר משפחתי חדש
          </a>
          {!canCreate && <p className="max-w-prose text-sm text-ink-muted">שמור למי שברשימת פותחי הספרים. בעמוד יש הסבר מי יכול להוסיף אתכם.</p>}
        </div>
      </div>
    </section>
  );
}
