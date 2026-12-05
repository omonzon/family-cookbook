import type { ReactNode } from 'react';

const TONES = {
  olive: 'bg-olive-soft text-ink border-olive',
  neutral: 'bg-sunken text-ink border-line',
} as const;

export function Chip({ tone = 'neutral', children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <li className={`inline-flex min-w-0 items-center gap-1 rounded-full border px-3 py-0.5 text-sm font-semibold ${TONES[tone]}`}>
      {children}
    </li>
  );
}
