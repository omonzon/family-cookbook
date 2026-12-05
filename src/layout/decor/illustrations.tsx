/**
 * Original illustrations drawn for this project (PLAN.md §13א feature 4).
 * Not derived from any icon set. currentColor only.
 *
 * Each `body` is the inner content of an `<svg viewBox="0 0 64 64">`.
 * Style: stroke-based line art, strokeWidth 2.5, round caps/joins, with
 * optional soft accent fills (currentColor at low opacity).
 */
import type { ReactNode } from 'react';

export interface Illustration {
  id: string;
  label: string;
  body: ReactNode;
}

/** Soft accent fill: currentColor at low opacity (never opaque). */
const SOFT = { fill: 'currentColor', fillOpacity: 0.18 } as const;

const n = (v: number): string => String(Math.round(v * 10) / 10);

/** A pointed leaf from base (sx,sy) to tip (tx,ty), `w` units wide at the belly. */
function leaf(sx: number, sy: number, tx: number, ty: number, w: number): string {
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.hypot(dx, dy);
  const px = (-dy / len) * w;
  const py = (dx / len) * w;
  const mx = (sx + tx) / 2;
  const my = (sy + ty) / 2;
  return `M${n(sx)} ${n(sy)} Q${n(mx + px)} ${n(my + py)} ${n(tx)} ${n(ty)} Q${n(mx - px)} ${n(my - py)} ${n(sx)} ${n(sy)}Z`;
}

/** Wraps shapes in the shared line-art group. */
function art(children: ReactNode): ReactNode {
  return (
    <g
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </g>
  );
}

/** One Shabbat candle with flame, wick, cup and foot, centred on x. */
function candle(cx: number): ReactNode {
  return (
    <>
      <path d={`M${cx} 21 Q${cx - 5} 16 ${cx} 6 Q${cx + 5} 16 ${cx} 21Z`} {...SOFT} />
      <path d={`M${cx} 21 V26`} />
      <path d={`M${cx - 4} 26 V44 M${cx + 4} 26 V44 M${cx - 4} 26 H${cx + 4}`} />
      <path d={`M${cx - 8} 44 H${cx + 8} Q${cx + 8} 50 ${cx} 50 Q${cx - 8} 50 ${cx - 8} 44Z`} />
      <path d={`M${cx} 50 V55 M${cx - 8} 58 H${cx + 8}`} />
    </>
  );
}

const oliveLeaves: ReadonlyArray<readonly [number, number, number, number]> = [
  [17, 50, 13, 39],
  [26, 43, 22, 32],
  [35, 35, 31, 24],
  [44.5, 24.5, 40, 14],
  [17, 50, 28, 54],
  [26, 43, 37, 47],
  [35, 35, 46, 39],
  [44.5, 24.5, 55, 29],
  [54, 12, 58, 4],
];

const wheatYs = [50, 40, 30] as const;

export const ILLUSTRATIONS: readonly Illustration[] = [
  {
    id: 'challah',
    label: 'חלה',
    body: art(
      <>
        <path
          d="M7 40 Q5 32 12 29 Q14 22 21 24 Q26 18 32 22 Q38 18 43 24 Q50 22 52 29 Q59 32 57 40 Q55 49 32 49 Q9 49 7 40Z"
          {...SOFT}
        />
        <path d="M13 31 L19 38 L13 45" />
        <path d="M22 28 L29 38 L22 48" />
        <path d="M35 28 L42 38 L35 48" />
        <path d="M45 31 L51 38 L45 45" />
      </>,
    ),
  },
  {
    id: 'olive-branch',
    label: 'ענף זית',
    body: art(
      <>
        <path d="M8 54 Q30 46 54 12" />
        {oliveLeaves.map(([sx, sy, tx, ty]) => (
          <path key={`${sx}-${sy}-${tx}-${ty}`} d={leaf(sx, sy, tx, ty, 3.6)} {...SOFT} />
        ))}
      </>,
    ),
  },
  {
    id: 'lemon',
    label: 'לימון',
    body: art(
      <>
        <path
          d="M5 34 Q9 32 12 26 Q20 16 32 16 Q44 16 52 26 Q55 32 59 34 Q55 36 52 42 Q44 52 32 52 Q20 52 12 42 Q9 36 5 34Z"
          {...SOFT}
        />
        <path d="M32 16 Q34 8 44 8 Q42 16 32 16Z" />
        <path d="M32 16 Q33 11 38 10" />
        <path d="M20 38 Q22 44 29 46" />
      </>,
    ),
  },
  {
    id: 'pomegranate',
    label: 'רימון',
    body: art(
      <>
        <path d="M25 19 Q10 25 11 41 Q13 57 32 58 Q51 57 53 41 Q54 25 39 19Z" {...SOFT} />
        <path d="M25 19 L26 11 L29 15 L32 8 L35 15 L38 11 L39 19" />
        <path d="M18 36 Q18 46 24 51" />
        <path d="M30 30 Q34 34 32 40" />
        <path d="M40 34 Q42 40 39 46" />
      </>,
    ),
  },
  {
    id: 'wheat',
    label: 'שיבולת',
    body: art(
      <>
        <path d="M32 58 V22" />
        {wheatYs.map((y) => (
          <g key={y}>
            <path d={leaf(32, y, 22, y - 10, 3.6)} {...SOFT} />
            <path d={leaf(32, y, 42, y - 10, 3.6)} {...SOFT} />
          </g>
        ))}
        <path d={leaf(32, 22, 32, 6, 3.6)} {...SOFT} />
      </>,
    ),
  },
  {
    id: 'teapot',
    label: 'קומקום תה',
    body: art(
      <>
        <path d="M14 36 Q14 54 32 54 Q50 54 50 36 Q50 28 32 28 Q14 28 14 36Z" {...SOFT} />
        <path d="M20 29 Q32 18 44 29" />
        <path d="M32 21 V17" />
        <circle cx={32} cy={15} r={2.5} />
        <path d="M49 36 Q57 35 58 24 L61 22 Q61 44 49 47" />
        <path d="M15 35 Q4 34 5 43 Q6 49 16 48" />
        <path d="M22 54 V58 H42 V54" />
      </>,
    ),
  },
  {
    id: 'rolling-pin',
    label: 'מערוך',
    body: art(
      <>
        <path
          d="M18 22 H46 Q50 22 50 26 V38 Q50 42 46 42 H18 Q14 42 14 38 V26 Q14 22 18 22Z"
          {...SOFT}
        />
        <path d="M14 32 H9 M50 32 H55" />
        <circle cx={7} cy={32} r={3.5} />
        <circle cx={57} cy={32} r={3.5} />
        <path d="M20 28 H44" />
      </>,
    ),
  },
  {
    id: 'whisk',
    label: 'מטרפה',
    body: art(
      <>
        <path d="M28 41 H36 L35 57 Q32 60 29 57Z" {...SOFT} />
        <path d="M30 41 C12 33 14 11 32 6" />
        <path d="M34 41 C52 33 50 11 32 6" />
        <path d="M31 41 C22 33 24 15 32 6" />
        <path d="M33 41 C42 33 40 15 32 6" />
        <path d="M32 41 V6" />
      </>,
    ),
  },
  {
    id: 'pot',
    label: 'סיר',
    body: art(
      <>
        <path d="M12 30 V48 Q12 56 20 56 H44 Q52 56 52 48 V30Z" {...SOFT} />
        <path d="M8 30 H56" />
        <path d="M14 30 Q14 21 32 21 Q50 21 50 30" />
        <circle cx={32} cy={17.5} r={2.5} />
        <path d="M12 38 H6 M52 38 H58" />
        <path d="M22 16 Q19 12 22 8" />
        <path d="M42 16 Q39 12 42 8" />
      </>,
    ),
  },
  {
    id: 'cutlery',
    label: 'סכין ומזלג',
    body: art(
      <>
        <path d="M14 7 V20 Q14 29 20 30 Q26 29 26 20 V7" />
        <path d="M20 7 V30 M20 30 V55" />
        <path d="M42 7 Q55 13 52 32 H42Z" {...SOFT} />
        <path d="M42 32 V54 Q42 58 47 58 Q52 58 52 54 V32" />
      </>,
    ),
  },
  {
    id: 'layer-cake',
    label: 'עוגת שכבות',
    body: art(
      <>
        <path d="M10 58 V48 Q10 46 12 46 H52 Q54 46 54 48 V58Z" {...SOFT} />
        <path d="M15 46 V37 Q15 35 17 35 H47 Q49 35 49 37 V46" />
        <path d="M20 35 V26 Q20 24 22 24 H42 Q44 24 44 26 V35" />
        <path d="M10 50 Q14 54 18 50 Q22 54 26 50 Q30 54 34 50 Q38 54 42 50 Q46 54 50 50 Q52 52 54 50" />
        <path d="M15 39 Q19 43 23 39 Q27 43 31 39 Q35 43 39 39 Q43 43 47 39 Q48 41 49 39" />
        <path d="M20 28 Q24 32 28 28 Q32 32 36 28 Q40 32 44 28" />
        <path d="M32 24 V17" />
        <path d="M32 14 Q36 11 32 5 Q28 11 32 14Z" />
        <path d="M6 58 H58" />
      </>,
    ),
  },
  {
    id: 'cupcake',
    label: 'מאפין',
    body: art(
      <>
        <path d="M14 40 H50 L45 59 H19Z" {...SOFT} />
        <path d="M25 42 L26 57 M32 42 V57 M39 42 L38 57" />
        <path d="M12 40 Q8 32 20 30 H44 Q56 32 52 40" />
        <path d="M18 30 Q18 22 26 21 H38 Q46 22 46 30" />
        <path d="M25 21 Q26 14 32 12 Q38 14 39 21" />
        <circle cx={32} cy={8} r={3.5} />
      </>,
    ),
  },
  {
    id: 'pita',
    label: 'פיתה',
    body: art(
      <>
        <circle cx={32} cy={32} r={26} {...SOFT} />
        <path d="M12 38 Q18 54 36 56" />
        <ellipse cx={38} cy={24} rx={5} ry={3} />
        <circle cx={22} cy={20} r={0.5} />
        <circle cx={26} cy={34} r={0.5} />
        <circle cx={44} cy={38} r={0.5} />
        <circle cx={33} cy={44} r={0.5} />
        <circle cx={47} cy={30} r={0.5} />
      </>,
    ),
  },
  {
    id: 'tomato',
    label: 'עגבנייה',
    body: art(
      <>
        <path d="M32 17 Q10 14 8 36 Q8 57 32 57 Q56 57 56 36 Q54 14 32 17Z" {...SOFT} />
        <path d="M32 17 Q24 16 16 21 Q25 24 32 17Z" />
        <path d="M32 17 Q40 16 48 21 Q39 24 32 17Z" />
        <path d="M32 17 Q27 24 30 30 Q34 24 32 17Z" />
        <path d="M32 17 Q32 10 36 6" />
        <path d="M15 36 Q15 45 22 50" />
      </>,
    ),
  },
  {
    id: 'garlic',
    label: 'שום',
    body: art(
      <>
        <path
          d="M32 8 Q36 16 42 20 Q56 26 54 40 Q52 54 32 54 Q12 54 10 40 Q8 26 22 20 Q28 16 32 8Z"
          {...SOFT}
        />
        <path d="M32 12 Q22 28 24 53" />
        <path d="M32 12 Q42 28 40 53" />
        <path d="M26 55 L25 59 M32 55 V60 M38 55 L39 59" />
      </>,
    ),
  },
  {
    id: 'chili',
    label: 'פלפל חריף',
    body: art(
      <>
        <path
          d="M18 20 Q12 44 38 54 Q48 58 58 54 Q50 50 46 44 Q38 34 34 18 Q26 14 18 20Z"
          {...SOFT}
        />
        <path d="M18 20 Q26 23 34 18" />
        <path d="M26 17 Q26 10 34 6" />
        <path d="M22 32 Q24 42 32 48" />
      </>,
    ),
  },
  {
    id: 'apple-honey',
    label: 'תפוח ודבש',
    body: art(
      <>
        <path
          d="M21 22 Q13 16 9 27 Q6 40 14 51 Q18 57 21 54 Q24 57 28 51 Q36 40 33 27 Q29 16 21 22Z"
          {...SOFT}
        />
        <path d="M21 22 Q21 15 25 10" />
        <path d="M25 14 Q32 8 38 12 Q32 18 25 14Z" />
        <path d="M43 34 H57 Q59 38 59 44 V54 Q59 58 55 58 H45 Q41 58 41 54 V44 Q41 38 43 34Z" {...SOFT} />
        <path d="M43 34 V29 H57 V34" />
        <path d="M50 45.5 L53.9 47.75 V52.25 L50 54.5 L46.1 52.25 V47.75Z" />
      </>,
    ),
  },
  {
    id: 'shabbat-candles',
    label: 'נרות שבת',
    body: art(
      <>
        {candle(20)}
        {candle(44)}
      </>,
    ),
  },
  {
    id: 'herb-sprig',
    label: 'צרור עשבי תיבול',
    body: art(
      <>
        <path d="M32 56 Q20 36 10 16" />
        <path d="M32 56 V14" />
        <path d="M32 56 Q44 36 54 16" />
        <path d={leaf(20.5, 35.5, 12, 34, 3)} {...SOFT} />
        <path d={leaf(15, 26, 6, 22, 3)} {...SOFT} />
        <path d={leaf(10, 16, 8, 7, 3)} {...SOFT} />
        <path d={leaf(43.5, 35.5, 52, 34, 3)} {...SOFT} />
        <path d={leaf(49, 26, 58, 22, 3)} {...SOFT} />
        <path d={leaf(54, 16, 56, 7, 3)} {...SOFT} />
        <path d={leaf(32, 34, 24, 28, 3)} {...SOFT} />
        <path d={leaf(32, 34, 40, 28, 3)} {...SOFT} />
        <path d={leaf(32, 24, 25, 17, 3)} {...SOFT} />
        <path d={leaf(32, 24, 39, 17, 3)} {...SOFT} />
        <path d={leaf(32, 14, 32, 5, 3)} {...SOFT} />
        <path d="M26 45 Q32 49 38 45" />
        <path d="M27 50 Q32 53 37 50" />
      </>,
    ),
  },
  {
    id: 'coffee-cup',
    label: 'כוס קפה',
    body: art(
      <>
        <path d="M12 28 H44 V40 Q44 54 28 54 Q12 54 12 40Z" {...SOFT} />
        <path d="M44 31 Q58 29 56 39 Q54 46 43 45" />
        <path d="M6 54 H50 Q48 59 28 59 Q8 59 6 54Z" />
        <path d="M19 21 Q15 17 19 13 Q23 9 19 6" />
        <path d="M28 21 Q24 17 28 13 Q32 9 28 6" />
        <path d="M37 21 Q33 17 37 13 Q41 9 37 6" />
      </>,
    ),
  },
];
