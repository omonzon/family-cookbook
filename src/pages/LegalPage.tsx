import { LEGAL, LEGAL_UPDATED, PROCESSORS, SITE_CONTACT, type LegalDocId, type LegalSection } from '../legal/content';

// The public legal documents (Phase 7 item 6, merged into src/legal/content.ts in Phase 8a):
// terms, privacy, the AI explanation and the accessibility statement. Readable signed out.

export function ContactLine() {
  return SITE_CONTACT ? (
    <p>
      לפניות: <bdi>{SITE_CONTACT.name}</bdi>,{' '}
      <a href={`mailto:${SITE_CONTACT.email}`} className="font-semibold text-accent-strong underline">
        <bdi>{SITE_CONTACT.email}</bdi>
      </a>
      .
    </p>
  ) : (
    <p>לפניות: דרך מנהל/ת הספר המשפחתי שלכם, שמעביר/ה אותן למי שמפעיל את האתר.</p>
  );
}

function Processors() {
  return (
    <ul className="flex min-w-0 flex-col gap-3" data-testid="processors">
      {PROCESSORS.map((p) => (
        <li key={p.name} className="flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-surface p-3">
          <span className="font-bold break-words">{p.name}</span>
          <span className="break-words">{p.purpose}.</span>
          <span className="break-words text-ink-muted">
            מה מקבל: {p.data}. איפה: {p.location}.
          </span>
        </li>
      ))}
    </ul>
  );
}

function Section({ s }: { s: LegalSection }) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="text-2xl font-bold">{s.title}</h2>
      {s.paragraphs?.map((p) => <p key={p}>{p}</p>)}
      {s.list && (
        <ul className="flex list-disc flex-col gap-1 ps-6">
          {s.list.map((li) => (
            <li key={li}>{li}</li>
          ))}
        </ul>
      )}
      {s.processors && <Processors />}
      {s.link && (
        <a href={s.link.href} className="inline-flex min-h-11 w-fit items-center font-semibold text-accent-strong underline">
          {s.link.label}
        </a>
      )}
      {s.contact && <ContactLine />}
    </section>
  );
}

export function LegalPage({ doc }: { doc: LegalDocId }) {
  const d = LEGAL[doc];
  return (
    <article className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-6 leading-relaxed" data-legal-doc={doc}>
      <h1 className="font-display text-4xl font-black">{d.title}</h1>
      {d.intro.map((p) => (
        <p key={p}>{p}</p>
      ))}
      {d.sections.map((s) => (
        <Section key={s.title} s={s} />
      ))}
      <p className="text-sm text-ink-muted">עודכן לאחרונה: {LEGAL_UPDATED}</p>
    </article>
  );
}
