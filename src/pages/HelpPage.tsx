import { ChevronDown } from 'lucide-react';
import { Fragment } from 'react';
import { VersionInfo } from '../components/VersionInfo';
import { HELP_LINKS, HELP_SECTIONS } from '../help/content';

// The help page (route #/help): the sections of src/help/content.ts as native <details>, closed at
// first. Public, like the legal pages, so it can be read before signing in.

// Latin words and web addresses inside Hebrew text keep their own direction ("URL Encode", a link).
const LATIN_RUN = /(https?:\/\/\S+|[A-Za-z][A-Za-z0-9-]*(?: [A-Za-z][A-Za-z0-9-]*)*)/g;

function Bullet({ text }: { text: string }) {
  const parts = text.split(LATIN_RUN);
  return (
    <li className="min-w-0 break-words">
      {parts.map((part, i) =>
        // `split` with one capture group puts the matches at the odd positions.
        i % 2 === 1 ? (
          <bdi key={i} dir="ltr" className="break-all">
            {part}
          </bdi>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </li>
  );
}

export function HelpPage() {
  return (
    <article className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6 leading-relaxed" data-testid="help-page">
      <header className="flex min-w-0 flex-col gap-2">
        <h1 className="font-display text-4xl font-black">עזרה</h1>
        <p className="text-ink-muted">כל מה שאפשר לעשות בספר, בשורות קצרות. לוחצים על נושא כדי לפתוח אותו.</p>
      </header>
      <div className="flex min-w-0 flex-col gap-3">
        {HELP_SECTIONS.map((s) => (
          <details key={s.id} id={`help-${s.id}`} className="group min-w-0 rounded-2xl border border-line bg-surface shadow-card">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-2xl px-4 py-2 marker:content-none [&::-webkit-details-marker]:hidden">
              <h2 className="min-w-0 text-xl font-bold">{s.title}</h2>
              <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
            </summary>
            <ul className="flex list-disc flex-col gap-2 border-t border-line px-4 py-3 ps-9">
              {s.bullets.map((b) => (
                <Bullet key={b} text={b} />
              ))}
            </ul>
          </details>
        ))}
      </div>
      <footer className="flex min-w-0 flex-col gap-4 border-t border-line pt-4">
        <nav aria-label="פרטיות ומידע משפטי" className="flex flex-wrap gap-x-5">
          {HELP_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="inline-flex min-h-11 items-center font-semibold text-accent-strong underline">
              {l.label}
            </a>
          ))}
        </nav>
        <VersionInfo testId="help-version" />
      </footer>
    </article>
  );
}
