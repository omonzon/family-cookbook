import { highlightSegments } from './segments';

/** Text with the words matching `terms` marked. Plain strings only, never HTML. */
export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  return (
    <bdi>
      {highlightSegments(text, terms).map((s, i) =>
        s.hit ? (
          <mark key={i} className="rounded bg-olive-soft px-0.5 text-ink">
            {s.text}
          </mark>
        ) : (
          s.text
        ),
      )}
    </bdi>
  );
}
