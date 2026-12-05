import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { useId } from 'react';

const BTN = {
  primary: 'bg-accent text-on-accent border-accent hover:bg-accent-strong hover:border-accent-strong',
  secondary: 'bg-surface text-ink border-line hover:border-accent',
  danger: 'bg-surface text-danger border-danger hover:bg-danger-soft',
} as const;

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BTN }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-full border px-5 text-base font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${BTN[variant]} ${className}`}
    />
  );
}

export function TextField({ label, hint, id: givenId, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-base font-semibold">
        {label}
      </label>
      <input
        {...props}
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink placeholder:text-ink-muted"
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextArea({ label, hint, id: givenId, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }) {
  const autoId = useId();
  const id = givenId ?? autoId;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-base font-semibold">
        {label}
      </label>
      <textarea
        rows={4}
        {...props}
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="min-h-24 w-full min-w-0 rounded-xl border border-line bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-muted"
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A pressed/unpressed chip button for multi-select filters and tags. */
export function ToggleChip({ pressed, onClick, children, icon }: { pressed: boolean; onClick: () => void; children: string; icon?: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex min-h-11 max-w-full min-w-0 items-center gap-1.5 rounded-full border px-4 text-base font-semibold break-words ${
        pressed ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:border-accent'
      }`}
    >
      {icon}
      <bdi className="min-w-0">{children}</bdi>
    </button>
  );
}

export function SelectField({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-base font-semibold">
        {label}
      </label>
      <select
        id={id}
        {...props}
        className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink"
      >
        {children}
      </select>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'success'; children: ReactNode }) {
  const styles = {
    info: 'border-line bg-sunken',
    error: 'border-danger bg-danger-soft',
    success: 'border-olive bg-olive-soft',
  }[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-xl border px-4 py-3 text-base ${styles}`}>
      {children}
    </div>
  );
}

export function Panel({ title, children, headingLevel = 2 }: { title: string; children: ReactNode; headingLevel?: 2 | 3 }) {
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
      <H className="text-2xl font-bold">{title}</H>
      {children}
    </section>
  );
}
