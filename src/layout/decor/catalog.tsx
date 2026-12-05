import { Avocado, Bread, Cheese, FlowerTulip, Heart, OrangeSlice, Pepper, Sparkle } from '@phosphor-icons/react';
import { CakeSlice, ChefHat, Cherry, Citrus, Coffee, Cookie, Croissant, Wheat } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DecorId } from '../../model/layout';
import { ILLUSTRATIONS } from './illustrations';

// Every decoration the page editor offers (PLAN.md §13א): the project's own illustrations,
// Lucide (ISC) and Phosphor (MIT). All draw in currentColor, so they follow the theme.
// No OpenMoji (CC BY-SA), no Canva or Magnific files.

export interface DecorEntry {
  id: DecorId;
  label: string;
  source: 'original' | 'lucide' | 'phosphor';
  /** The SVG, filling its box. */
  render: (className: string) => ReactNode;
}

const lucide = (id: DecorId, label: string, Icon: typeof Cookie): DecorEntry => ({
  id,
  label,
  source: 'lucide',
  render: (className) => <Icon aria-hidden="true" focusable="false" className={className} strokeWidth={1.75} />,
});
const phosphor = (id: DecorId, label: string, Icon: typeof Bread): DecorEntry => ({
  id,
  label,
  source: 'phosphor',
  render: (className) => <Icon aria-hidden="true" focusable="false" className={className} weight="light" />,
});

export const DECOR_CATALOG: readonly DecorEntry[] = [
  ...ILLUSTRATIONS.map(
    (i): DecorEntry => ({
      id: i.id as DecorId,
      label: i.label,
      source: 'original',
      render: (className) => (
        <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className={className}>
          {i.body}
        </svg>
      ),
    }),
  ),
  lucide('lucide-croissant', 'קרואסון', Croissant),
  lucide('lucide-cake-slice', 'פרוסת עוגה', CakeSlice),
  lucide('lucide-cookie', 'עוגייה', Cookie),
  lucide('lucide-cherry', 'דובדבנים', Cherry),
  lucide('lucide-citrus', 'פלח הדר', Citrus),
  lucide('lucide-wheat', 'חיטה', Wheat),
  lucide('lucide-coffee', 'ספל', Coffee),
  lucide('lucide-chef-hat', 'כובע שף', ChefHat),
  phosphor('ph-avocado', 'אבוקדו', Avocado),
  phosphor('ph-bread', 'לחם', Bread),
  phosphor('ph-cheese', 'גבינה', Cheese),
  phosphor('ph-pepper', 'פלפל', Pepper),
  phosphor('ph-orange-slice', 'פרוסת תפוז', OrangeSlice),
  phosphor('ph-flower-tulip', 'פרח', FlowerTulip),
  phosphor('ph-sparkle', 'נצנוץ', Sparkle),
  phosphor('ph-heart', 'לב', Heart),
];

const BY_ID = new Map(DECOR_CATALOG.map((d) => [d.id, d]));
export const decorEntry = (id: DecorId): DecorEntry | undefined => BY_ID.get(id);
