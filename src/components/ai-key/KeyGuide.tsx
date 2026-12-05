import { ChevronDown, ChevronUp, CreditCard, ExternalLink, HelpCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { KeyTier } from '../../ai/keyStore';

interface KeyGuideProps {
  selectedTier: KeyTier;
  defaultOpen?: boolean;
}

export function KeyGuide({ selectedTier, defaultOpen = false }: KeyGuideProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [activeTab, setActiveTab] = useState<KeyTier>(selectedTier);

  const effectiveTab = open ? activeTab : selectedTier;

  return (
    <div className="overflow-hidden rounded-xl border border-line bg-sunken">
      <button
        type="button"
        onClick={() => {
          setActiveTab(selectedTier);
          setOpen((prev) => !prev);
        }}
        className="flex min-h-11 w-full items-center justify-between px-3.5 py-2.5 text-start transition-colors hover:bg-surface"
      >
        <span className="flex items-center gap-2 text-xs font-bold text-ink">
          <HelpCircle className="size-4 shrink-0 text-accent" aria-hidden="true" />
          איך משיגים מפתח Gemini? (מדריך מהיר)
        </span>
        {open ? (
          <ChevronUp className="size-4 text-ink-muted" aria-hidden="true" />
        ) : (
          <ChevronDown className="size-4 text-ink-muted" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="space-y-3 border-t border-line p-3.5 text-xs">
          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => setActiveTab('free')}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold transition-all ${
                effectiveTab === 'free'
                  ? 'bg-accent text-paper'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              מסלול חינמי
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('paid')}
              className={`flex min-h-11 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold transition-all ${
                effectiveTab === 'paid'
                  ? 'bg-olive text-paper'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <CreditCard className="size-3.5" aria-hidden="true" />
              מפתח עם אמצעי תשלום (Pro)
            </button>
          </div>

          {effectiveTab === 'free' ? (
            <div className="space-y-2.5 text-ink">
              <ol className="list-inside list-decimal space-y-1.5 leading-relaxed">
                <li>היכנסו ל-Google AI Studio עם חשבון Google שלכם.</li>
                <li>לחצו על ״Get API key״ ואז על ״Create API key״.</li>
                <li>העתיקו את המפתח (מתחיל ב-AIzaSy או ב-AQ.) והדביקו בשדה למטה.</li>
              </ol>
              <div className="rounded-lg border border-line bg-surface p-2.5 text-[11px] leading-relaxed">
                <strong>חשוב לדעת (חינמי):</strong> מוגבל ל-~15 בקשות בדקה ומודלי Flash. Google עשויה להשתמש בתוכן הבקשות לשיפור מודלים לפי תנאי השירות החינמי.
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 text-ink">
              <ol className="list-inside list-decimal space-y-1.5 leading-relaxed">
                <li>היכנסו ל-Google AI Studio ולחצו על ״Get API key״.</li>
                <li>לצד הפרויקט שלכם, לחצו על ״Set up Billing״ (הגדרת חיוב ב-Google Cloud) וחברו אמצעי תשלום.</li>
                <li>לאחר חיבור החיוב, צרו או העתיקו את ה-API Key מאותו פרויקט והדביקו כאן.</li>
              </ol>
              <div className="space-y-1 rounded-lg border border-line bg-surface p-2.5 text-[11px] leading-relaxed">
                <div className="flex items-center gap-1.5 font-bold">
                  <ShieldCheck className="size-3.5 shrink-0 text-olive" aria-hidden="true" />
                  יתרונות מסלול Pay-as-you-go:
                </div>
                <p>פתיחת מודל Gemini 2.5 Pro ו-3.5 Flash החזקים ביותר, מכסות גבוהות משמעותית, והגנת פרטיות מלאה (Google אינה מאמנת מודלים על מידע ממפתחות בתשלום).</p>
              </div>
            </div>
          )}

          <a
            href="https://aistudio.google.com/app/apikey"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-accent bg-surface py-2 text-xs font-bold text-accent-strong transition-colors hover:bg-sunken"
          >
            פתיחת Google AI Studio להפקת מפתח
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        </div>
      )}
    </div>
  );
}

