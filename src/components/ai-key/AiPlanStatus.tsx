import { CheckCircle2, CreditCard, Key, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react';
import { useAiKeyConfig } from '../../ai/keyStore';
import { Button } from '../ui';

interface AiPlanStatusProps {
  onOpenModal: () => void;
}

export function AiPlanStatus({ onOpenModal }: AiPlanStatusProps) {
  const cfg = useAiKeyConfig();
  const hasKey = Boolean(cfg.geminiKey);
  const check = cfg.modelCheck;
  const detectedTier = check?.detectedTier;
  const activeModel =
    cfg.chosenModels?.extract ||
    check?.chosenModels.extract ||
    (hasKey ? 'gemini-2.5-flash' : 'מפתח שרת משותף');

  const getBadgeStyle = () => {
    if (!hasKey) {
      return {
        label: 'ברירת מחדל (שרת)',
        badgeClass: 'border-line bg-surface text-ink-muted',
        icon: <Key className="size-3.5 text-ink-muted" aria-hidden="true" />,
      };
    }
    if (detectedTier === 'invalid') {
      return {
        label: 'מפתח לא תקין',
        badgeClass: 'border-danger bg-danger-soft text-danger',
        icon: <ShieldAlert className="size-3.5 text-danger" aria-hidden="true" />,
      };
    }
    if (detectedTier === 'paid' || cfg.keyTier === 'paid') {
      return {
        label: 'מסלול בתשלום (Pro)',
        badgeClass: 'border-olive bg-olive-soft text-olive',
        icon: <CreditCard className="size-3.5 text-olive" aria-hidden="true" />,
      };
    }
    return {
      label: 'מסלול חינמי (אישי)',
      badgeClass: 'border-accent bg-sunken text-accent-strong',
      icon: <Sparkles className="size-3.5 text-accent-strong" aria-hidden="true" />,
    };
  };

  const badge = getBadgeStyle();

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="ai-plan-status">
      <p className="text-sm font-semibold text-ink-muted">מפתח AI וחיבור ל-Gemini</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${badge.badgeClass}`}>
          {badge.icon}
          {badge.label}
        </span>
        {hasKey && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
            <CheckCircle2 className="size-3.5 text-olive" aria-hidden="true" />
            מודל פעיל: <bdi dir="ltr" className="font-mono">{activeModel}</bdi>
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onOpenModal} data-testid="open-ai-key-modal">
          <RefreshCw aria-hidden="true" className="size-4 shrink-0" />
          {hasKey ? 'ניהול ובדיקת מפתח AI' : 'הגדרת מפתח AI אישי'}
        </Button>
      </div>
    </div>
  );
}

