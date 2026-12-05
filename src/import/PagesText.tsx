// A page range in running Hebrew text. The numbers and the dash are one left-to-right run: with the dash
// left to the paragraph's direction "6–11" is drawn as "11–6" in a right-to-left line.

/** "עמודים 6–11", "עמוד 7", or with `short` "עמ׳ 6–11" / "עמ׳ 7". */
export function PagesText({ from, to, short = false }: { from: number; to: number; short?: boolean }) {
  const word = short ? 'עמ׳' : from === to ? 'עמוד' : 'עמודים';
  return (
    <>
      {word} <bdi dir="ltr">{from === to ? from : `${from}–${to}`}</bdi>
    </>
  );
}
