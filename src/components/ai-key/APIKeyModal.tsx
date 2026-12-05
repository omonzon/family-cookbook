import { AlertCircle, CheckCircle2, CreditCard, Key, Loader2, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { looksLikeGeminiKey, normalizeKeyInput } from '../../ai/aiKeyFormat';
import { clearAiKeyConfig, saveAiKeyConfig, useAiKeyConfig, type KeyTier } from '../../ai/keyStore';
import { runGeminiModelCheck, type ModelCheckRecord, type ModelProbeEntry } from '../../ai/modelCheck';
import { Button } from '../ui';
import { KeyGuide } from './KeyGuide';
import { ModelCheckList } from './ModelCheckList';

interface APIKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function APIKeyModal({ isOpen, onClose }: APIKeyModalProps) {
  if (!isOpen) return null;
  return <APIKeyModalDialog onClose={onClose} />;
}

function APIKeyModalDialog({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const cfg = useAiKeyConfig();

  const [geminiKey, setGeminiKey] = useState(cfg.geminiKey);
  const [keyTier, setKeyTier] = useState<KeyTier>(cfg.keyTier);
  const [inFlight, setInFlight] = useState<Record<string, ModelProbeEntry>>({});
  const [localRecord, setLocalRecord] = useState<ModelCheckRecord | undefined>(cfg.modelCheck);
  const [isChecking, setIsChecking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isChecking) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isChecking, onClose]);

  const trimmedGemini = normalizeKeyInput(geminiKey);
  const geminiFormatError = trimmedGemini.length > 0 && !looksLikeGeminiKey(trimmedGemini);

  const handleVerifyAndSave = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);

    if (!trimmedGemini) {
      clearAiKeyConfig();
      setLocalRecord(undefined);
      setSuccessMessage('המפתח האישי הוסר. האתר ישתמש במפתח ברירת המחדל של השרת.');
      return;
    }

    if (geminiFormatError) {
      setErrorMessage('פורמט המפתח אינו תקין. מפתח Gemini תקין מתחיל ב-AIzaSy או ב-AQ.');
      return;
    }

    setIsChecking(true);
    setInFlight({});

    try {
      const record = await runGeminiModelCheck(trimmedGemini, keyTier, {
        onProgress: (entry) => {
          setInFlight((prev) => ({ ...prev, [entry.model]: entry }));
        },
      });
      setLocalRecord(record);

      if (record.detectedTier === 'invalid') {
        setErrorMessage('המפתח נדחה על ידי Google. בדקו שהעתקתם אותו במלואו מ-Google AI Studio.');
        return;
      }

      const availableCount = record.entries.filter((e) => e.status === 'available').length;
      if (availableCount === 0) {
        setErrorMessage('אף מודל לא הגיב בהצלחה. ייתכן שהמכסה מלאה או שיש בעיית חיבור.');
      } else {
        setSuccessMessage(
          `המפתח אומת ונשמר! נבחר אוטומטית המודל הטוב ביותר: ${record.chosenModels.extract}`,
        );
      }

      saveAiKeyConfig({
        geminiKey: trimmedGemini,
        keyTier,
        chosenModels: record.chosenModels,
        modelCheck: record,
      });
    } finally {
      setIsChecking(false);
    }
  };

  const handleClear = () => {
    clearAiKeyConfig();
    setGeminiKey('');
    setLocalRecord(undefined);
    setErrorMessage(null);
    setSuccessMessage('המפתח האישי נמחק מהמכשיר.');
  };

  return (
    <div
      data-overlay
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isChecking) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="api-key-modal"
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card"
      >
        <div className="flex items-center justify-between border-b border-line bg-sunken px-5 py-4">
          <div className="flex items-center gap-2.5 text-ink">
            <div className="rounded-lg bg-surface p-2 text-accent-strong">
              <Key className="size-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id={titleId} className="text-lg leading-tight font-bold">
                הגדרות מפתח AI (Gemini)
              </h2>
              <p className="text-xs text-ink-muted">
                המפתח נשמר בדפדפן שלכם בלבד ומשמש לזיהוי אוטומטי של המודל הטוב ביותר
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="סגירת חלון מפתח AI"
            disabled={isChecking}
            onClick={onClose}
            className="inline-grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink hover:border-accent"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="space-y-2">
            <label className="block text-xs font-bold tracking-wider text-ink-muted uppercase">
              סוג החשבון של המפתח
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setKeyTier('free')}
                className={`flex min-h-11 flex-col items-start gap-1 rounded-xl border p-3 text-start transition-all ${
                  keyTier === 'free'
                    ? 'border-accent bg-sunken ring-2 ring-accent/20'
                    : 'border-line bg-surface hover:bg-sunken'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Sparkles className="size-4 text-accent-strong" aria-hidden="true" />
                  מסלול חינמי (Free)
                </div>
                <span className="text-[11px] leading-snug text-ink-muted">
                  ללא כרטיס אשראי · מוגבל ל-~15 בקשות בדקה ומודלי Flash
                </span>
              </button>

              <button
                type="button"
                onClick={() => setKeyTier('paid')}
                className={`flex min-h-11 flex-col items-start gap-1 rounded-xl border p-3 text-start transition-all ${
                  keyTier === 'paid'
                    ? 'border-olive bg-olive-soft ring-2 ring-olive/20'
                    : 'border-line bg-surface hover:bg-sunken'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <CreditCard className="size-4 text-olive" aria-hidden="true" />
                  עם אמצעי תשלום (Pro)
                </div>
                <span className="text-[11px] leading-snug text-ink-muted">
                  Pay-as-you-go · פותח את Gemini 2.5 Pro ו-3.5 Flash ומכסה גבוהה
                </span>
              </button>
            </div>
          </div>

          <KeyGuide selectedTier={keyTier} defaultOpen={!cfg.geminiKey} />

          <div className="space-y-1.5">
            <label htmlFor="gemini-api-key-input" className="block text-sm font-bold text-ink">
              מפתח Google Gemini API
            </label>
            <input
              id="gemini-api-key-input"
              type="password"
              dir="ltr"
              value={geminiKey}
              onChange={(e) => {
                setGeminiKey(e.target.value);
                setErrorMessage(null);
                setSuccessMessage(null);
              }}
              placeholder="AIzaSy... / AQ..."
              className={`min-h-11 w-full rounded-xl border bg-surface px-4 py-2.5 font-mono text-sm text-ink outline-none ${
                geminiFormatError ? 'border-danger' : 'border-line focus:border-accent'
              }`}
            />
            {geminiFormatError && (
              <p className="flex items-center gap-1 text-xs font-medium text-danger">
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                מפתח Gemini תקין מתחיל ב-AIzaSy או ב-AQ. (ללא רווחים).
              </p>
            )}
          </div>

          {(isChecking || localRecord) && (
            <ModelCheckList
              record={localRecord}
              inFlightEntries={inFlight}
              isChecking={isChecking}
            />
          )}

          {errorMessage && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger bg-danger-soft p-3 text-xs font-medium text-danger">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && !errorMessage && (
            <div role="status" className="flex items-start gap-2 rounded-xl border border-olive bg-olive-soft p-3 text-xs font-medium text-olive">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div className="flex flex-wrap gap-2">
              {cfg.geminiKey && (
                <Button onClick={handleClear} disabled={isChecking}>
                  <Trash2 className="size-4" aria-hidden="true" />
                  מחיקת מפתח אישי
                </Button>
              )}
              <Button onClick={onClose} disabled={isChecking}>
                סגירה
              </Button>
            </div>
            <Button
              variant="primary"
              onClick={() => void handleVerifyAndSave()}
              disabled={isChecking || geminiFormatError}
              data-testid="save-and-check-ai-key"
            >
              {isChecking ? (
                <>
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  בודק מודלים וזמינות...
                </>
              ) : (
                <>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  שמור ובדוק מודלים
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
