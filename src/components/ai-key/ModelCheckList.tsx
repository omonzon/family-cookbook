import { AlertTriangle, CheckCircle2, Loader2, Sparkles, XCircle } from 'lucide-react';
import { CANDIDATE_MODELS, type ModelCheckRecord, type ModelProbeEntry } from '../../ai/modelCheck';

interface ModelCheckListProps {
  record?: ModelCheckRecord;
  inFlightEntries?: Record<string, ModelProbeEntry>;
  isChecking: boolean;
}

const MODEL_DESCRIPTIONS: Record<string, { label: string; badge: string }> = {
  'gemini-3.5-flash': { label: 'Gemini 3.5 Flash', badge: 'דור חדש ומהיר' },
  'gemini-2.5-pro': { label: 'Gemini 2.5 Pro', badge: 'חשיבה מעמיקה' },
  'gemini-2.5-flash': { label: 'Gemini 2.5 Flash', badge: 'מומלץ ומאוזן' },
  'gemini-flash-latest': { label: 'Gemini Flash (Latest)', badge: 'מהיר וחסכוני' },
  'gemini-flash-lite-latest': { label: 'Gemini Flash Lite', badge: 'גיבוי קל ומהיר' },
};

export function ModelCheckList({ record, inFlightEntries, isChecking }: ModelCheckListProps) {
  const entriesByModel: Record<string, ModelProbeEntry | undefined> = {};
  if (record?.entries) {
    for (const e of record.entries) {
      entriesByModel[e.model] = e;
    }
  }
  if (inFlightEntries) {
    for (const [k, v] of Object.entries(inFlightEntries)) {
      entriesByModel[k] = v;
    }
  }

  const chosenSet = new Set<string>(
    record ? [record.chosenModels.chat, record.chosenModels.extract] : [],
  );

  const statusLabel = (entry: ModelProbeEntry | undefined): { text: string; color: string } => {
    if (!entry) {
      return isChecking
        ? { text: 'בודק זמינות...', color: 'text-accent-strong' }
        : { text: 'טרם נבדק', color: 'text-ink-muted' };
    }
    switch (entry.status) {
      case 'available':
        return {
          text: entry.latencyMs ? `פעיל (${entry.latencyMs}ms)` : 'פעיל וזמין',
          color: 'text-olive',
        };
      case 'quota_exhausted':
        return {
          text: entry.message || 'מכסה מלאה / דורש חיוב',
          color: 'text-accent-strong',
        };
      case 'not_found':
        return {
          text: 'לא זמין בחשבון',
          color: 'text-ink-muted',
        };
      case 'invalid_key':
        return {
          text: 'מפתח לא תקין',
          color: 'text-danger',
        };
      case 'network_error':
      default:
        return {
          text: entry.message || 'שגיאת חיבור',
          color: 'text-danger',
        };
    }
  };

  return (
    <div className="space-y-2" data-testid="model-check-list">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold tracking-wider text-ink-muted uppercase">
          בדיקת מודלים וזמינות אמת
        </span>
        {record?.checkedAt && !isChecking && (
          <span className="text-[11px] text-ink-muted">
            נבדק לאחרונה:{' '}
            {new Date(record.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {CANDIDATE_MODELS.map((modelId) => {
          const meta = MODEL_DESCRIPTIONS[modelId] || { label: modelId, badge: '' };
          const entry = entriesByModel[modelId];
          const isChosen = chosenSet.has(modelId) && entry?.status === 'available';
          const status = statusLabel(entry);

          return (
            <div
              key={modelId}
              className={`flex items-center justify-between gap-2 px-3 py-2.5 text-xs transition-colors ${
                isChosen ? 'bg-sunken' : ''
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {!entry && isChecking ? (
                  <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
                ) : entry?.status === 'available' ? (
                  <CheckCircle2 className="size-4 shrink-0 text-olive" aria-hidden="true" />
                ) : entry?.status === 'quota_exhausted' ? (
                  <AlertTriangle className="size-4 shrink-0 text-accent" aria-hidden="true" />
                ) : entry ? (
                  <XCircle className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
                ) : (
                  <div className="size-4 shrink-0 rounded-full border border-line" />
                )}

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-mono font-bold text-ink" dir="ltr">
                      {meta.label}
                    </span>
                    {meta.badge && (
                      <span className="rounded-md bg-sunken px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                        {meta.badge}
                      </span>
                    )}
                    {isChosen && (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-olive-soft px-1.5 py-0.5 text-[10px] font-bold text-olive">
                        <Sparkles className="size-2.5" aria-hidden="true" />
                        נבחר אוטומטית
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <span className={`shrink-0 text-[11px] font-semibold ${status.color}`}>
                {status.text}
              </span>
            </div>
          );
        })}
      </div>

      {record && !isChecking && record.detectedTier !== 'invalid' && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-sunken px-3 py-2 text-[11px] text-ink">
          <span>
            המודל שנבחר לייבוא וניתוח: <strong className="font-mono text-accent-strong" dir="ltr">{record.chosenModels.extract}</strong>
          </span>
          <span>
            ליועץ המטבח: <strong className="font-mono text-olive" dir="ltr">{record.chosenModels.chat}</strong>
          </span>
        </div>
      )}
    </div>
  );
}

