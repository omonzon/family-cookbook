import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import type { ThemePref } from '../prefs/theme';

const OPTIONS: { value: ThemePref; label: string; Icon: LucideIcon }[] = [
  { value: 'system', label: 'לפי המכשיר', Icon: Monitor },
  { value: 'light', label: 'בהיר', Icon: Sun },
  { value: 'dark', label: 'כהה', Icon: Moon },
];

interface Props {
  value: ThemePref;
  onChange: (pref: ThemePref) => void;
}

export function ThemeSwitcher({ value, onChange }: Props) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold text-ink-muted">מצב תצוגה</legend>
      <div className="flex flex-wrap gap-2">
        {OPTIONS.map(({ value: v, label, Icon }) => (
          <label
            key={v}
            className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-4 text-base has-checked:border-accent has-checked:bg-accent has-checked:text-on-accent has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus"
          >
            <input
              type="radio"
              name="theme"
              value={v}
              checked={value === v}
              onChange={() => onChange(v)}
              className="sr-only"
            />
            <Icon aria-hidden="true" className="size-[1.125em] shrink-0" />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
