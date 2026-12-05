import type { Anchor, LayoutDecor } from '../model/layout';
import { decorEntry } from './decor/catalog';
import { DECOR_IMAGE_WIDTH_CLASS, DECOR_SIZE_CLASS } from './styles';

// Positions inside a photo. Margins in % are a share of the photo's *width* (CSS), matching
// DECOR_INSET in src/model/layout.ts, which the schema uses to keep decorations off the focal point.
const ON_IMAGE: Record<Anchor, string> = {
  'top-start': 'top-0 start-0 mt-[4%] ms-[4%]',
  'top-end': 'top-0 end-0 mt-[4%] me-[4%]',
  'bottom-start': 'bottom-0 start-0 mb-[4%] ms-[4%]',
  'bottom-end': 'bottom-0 end-0 mb-[4%] me-[4%]',
  // The page is always RTL: start-1/2 is `right: 50%`, so shift right by half the width.
  center: 'top-1/2 start-1/2 -translate-y-1/2 translate-x-1/2',
};

/** A decoration: decorative only (aria-hidden), drawn in the accent colour, rotated a little. */
export function Decoration({ decor, on }: { decor: LayoutDecor; on: 'image' | 'heading' }) {
  const entry = decorEntry(decor.decorationId);
  if (!entry) return null;
  const style = decor.rotate ? { rotate: `${decor.rotate}deg` } : undefined;
  if (on === 'image') {
    return (
      <span
        data-decor
        aria-hidden="true"
        className={`pointer-events-none absolute grid aspect-square place-items-center rounded-full bg-surface/85 p-[3%] text-accent ${ON_IMAGE[decor.anchor]} ${DECOR_IMAGE_WIDTH_CLASS[decor.size]}`}
        style={style}
      >
        {entry.render('size-full')}
      </span>
    );
  }
  return (
    <span data-decor aria-hidden="true" className={`inline-grid shrink-0 place-items-center text-accent ${DECOR_SIZE_CLASS[decor.size]}`} style={style}>
      {entry.render('size-full')}
    </span>
  );
}
