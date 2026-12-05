import { Minus, Plus } from 'lucide-react';
import { TEXT_SIZES, stepTextSize, type TextSize } from '../prefs/textSize';

interface Props {
  value: TextSize;
  onChange: (size: TextSize) => void;
}

const btn =
  'grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink hover:border-accent disabled:cursor-not-allowed disabled:opacity-60';

export function TextSizeControl({ value, onChange }: Props) {
  const min = TEXT_SIZES[0];
  const max = TEXT_SIZES[TEXT_SIZES.length - 1];
  return (
    <div role="group" aria-labelledby="text-size-label" className="min-w-0">
      <p id="text-size-label" className="mb-2 text-sm font-semibold text-ink-muted">
        גודל טקסט
      </p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className={btn}
          aria-label="הקטנת הטקסט"
          disabled={value === min}
          onClick={() => onChange(stepTextSize(value, -1))}
        >
          <Minus aria-hidden="true" className="size-5" />
        </button>
        <output aria-live="polite" className="min-w-[4ch] text-center text-lg font-semibold tabular-nums">
          <bdi>{value}%</bdi>
        </output>
        <button
          type="button"
          className={btn}
          aria-label="הגדלת הטקסט"
          disabled={value === max}
          onClick={() => onChange(stepTextSize(value, 1))}
        >
          <Plus aria-hidden="true" className="size-5" />
        </button>
      </div>
    </div>
  );
}
