import { BookOpen, CircleQuestionMark, LogOut, Settings2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { TextSize } from '../prefs/textSize';
import type { ThemePref } from '../prefs/theme';
import { APIKeyModal } from './ai-key/APIKeyModal';
import { AiPlanStatus } from './ai-key/AiPlanStatus';
import { TextSizeControl } from './TextSizeControl';
import { ThemeSwitcher } from './ThemeSwitcher';
import { Button } from './ui';
import { VersionInfo } from './VersionInfo';

export interface AccountInfo {
  email: string;
  hasGoogle: boolean;
  onConnectGoogle: () => void;
  onSignOut: () => void;
  message?: string | null;
}

interface Props {
  theme: ThemePref;
  onTheme: (pref: ThemePref) => void;
  textSize: TextSize;
  onTextSize: (size: TextSize) => void;
  /** Family switcher, shown in the header row when the user belongs to more than one family. */
  switcher?: ReactNode;
  /** 1113b: the family menu's panel (invite, new family), full width below the header row. */
  familyPanel?: ReactNode;
  account?: AccountInfo;
}

export function AppHeader({ theme, onTheme, textSize, onTextSize, switcher, familyPanel, account }: Props) {
  const [open, setOpen] = useState(false);
  const [aiKeyModalOpen, setAiKeyModalOpen] = useState(false);
  const panelId = useId();
  return (
    <header data-print-hide className="border-b border-line bg-surface print:hidden">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <a href="#/" className="flex min-h-11 min-w-0 items-center gap-2 text-ink no-underline">
          <BookOpen aria-hidden="true" className="size-7 shrink-0 text-accent" />
          <span className="font-display text-xl leading-tight font-bold sm:text-2xl">ספר המתכונים של המשפחה</span>
        </a>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          {switcher}
          <a
            href="#/help"
            aria-label="עזרה"
            title="עזרה"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line text-ink hover:border-accent"
          >
            <CircleQuestionMark aria-hidden="true" className="size-5" />
          </a>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
            className="flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-base font-semibold text-ink hover:border-accent aria-expanded:border-accent aria-expanded:bg-sunken"
          >
            <Settings2 aria-hidden="true" className="size-5 shrink-0" />
            {account ? 'הגדרות' : 'תצוגה'}
          </button>
        </div>
      </div>
      {familyPanel}
      {open && (
        <section id={panelId} aria-label={account ? 'הגדרות' : 'הגדרות תצוגה'} className="border-t border-line bg-sunken">
          <div className="mx-auto flex max-w-6xl flex-wrap gap-x-10 gap-y-6 px-4 py-4">
            <ThemeSwitcher value={theme} onChange={onTheme} />
            <TextSizeControl value={textSize} onChange={onTextSize} />
            <VersionInfo />
            {account && <AiPlanStatus onOpenModal={() => setAiKeyModalOpen(true)} />}
            {account && (
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-sm font-semibold text-ink-muted">החשבון שלי</p>
                <p className="min-w-0 font-semibold">
                  <bdi>{account.email}</bdi>
                </p>
                <div className="flex flex-wrap gap-2">
                  <a href="#/account" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center rounded-full border border-line bg-surface px-5 font-semibold text-ink no-underline hover:border-accent">
                    החשבון שלי ופרטיות
                  </a>
                  {!account.hasGoogle && <Button onClick={account.onConnectGoogle}>חיבור חשבון Google</Button>}
                  <Button onClick={account.onSignOut}>
                    <LogOut aria-hidden="true" className="size-5 shrink-0" />
                    התנתקות
                  </Button>
                </div>
                {account.message && (
                  <p role="status" className="text-sm">
                    {account.message}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      )}
      <APIKeyModal isOpen={aiKeyModalOpen} onClose={() => setAiKeyModalOpen(false)} />
    </header>
  );
}
