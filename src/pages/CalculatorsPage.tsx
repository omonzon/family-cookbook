import { ArrowRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { SelectField, TextField } from '../components/ui';
import {
  EGG_SIZES,
  bestVolume,
  cForGasMark,
  convertEggs,
  convertVolume,
  densityForName,
  describeFactor,
  fToC,
  gasMarkForC,
  gramsToVolume,
  niceQty,
  ovenRound,
  panFactor,
  volumeToGrams,
  type EggSize,
  type Pan,
  type VolumeKey,
} from '../calc';
import { DENSITY_G_PER_CUP } from '../calc/density';
import { INGREDIENTS } from '../model/ingredients';

// Kitchen calculators (PLAN.md §4 item 5). Pure functions in src/calc; this page is only inputs.
// Israeli cup = 240 ml.

const VOLUME_LABELS: Record<VolumeKey, string> = { cup: 'כוסות', tbsp: 'כפות', tsp: 'כפיות', ml: 'מ״ל', l: 'ליטר' };
const VOLUME_KEYS: VolumeKey[] = ['cup', 'tbsp', 'tsp', 'ml', 'l'];
const EGG_LABELS: Record<EggSize, string> = { S: 'S (קטנה)', M: 'M (בינונית)', L: 'L (גדולה)', XL: 'XL (גדולה מאוד)' };

/** Hebrew names of the ingredients we know a density for (for the suggestion list). */
const DENSITY_NAMES = Object.keys(DENSITY_G_PER_CUP)
  .map((id) => INGREDIENTS.find((e) => e.id === id)?.he[0])
  .filter((n): n is string => Boolean(n))
  .sort((a, b) => a.localeCompare(b, 'he'));

const num = (s: string): number | null => {
  const v = Number(s.trim().replace(',', '.'));
  return s.trim() !== '' && Number.isFinite(v) ? v : null;
};

function Card({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card">
      <h2 id={id} className="text-2xl font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Result({ children }: { children: ReactNode }) {
  return (
    <p className="min-w-0 rounded-xl bg-sunken px-4 py-3 text-lg font-semibold" role="status" aria-live="polite">
      {children}
    </p>
  );
}

function CupsToGrams() {
  const listId = useId();
  const [name, setName] = useState('קמח לבן');
  const [amount, setAmount] = useState('1');
  const [unit, setUnit] = useState<VolumeKey>('cup');
  const [grams, setGrams] = useState('');
  const d = densityForName(name);
  const a = num(amount);
  const g = num(grams);
  return (
    <Card title="כוסות ↔ גרמים">
      <div className="flex min-w-0 flex-col gap-1">
        <TextField label="רכיב" value={name} onChange={(e) => setName(e.target.value)} list={listId} maxLength={60} hint="למשל קמח, סוכר, חמאה, אורז" />
        <datalist id={listId}>
          {DENSITY_NAMES.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <TextField label="כמות" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} maxLength={8} />
        <SelectField label="יחידה" value={unit} onChange={(e) => setUnit(e.target.value as VolumeKey)}>
          {VOLUME_KEYS.map((k) => (
            <option key={k} value={k}>
              {VOLUME_LABELS[k]}
            </option>
          ))}
        </SelectField>
      </div>
      <Result>
        {!d ? (
          'עוד אין לנו משקל לכוס של הרכיב הזה.'
        ) : a === null ? (
          'כתבו כמות.'
        ) : (
          <>
            <bdi>
              {niceQty(a)} {VOLUME_LABELS[unit]}
            </bdi>{' '}
            ≈ <bdi>{Math.round(volumeToGrams(a, unit, d.gPerCup))} גרם</bdi>
          </>
        )}
      </Result>
      <TextField label="ובכיוון ההפוך: גרמים" inputMode="decimal" dir="ltr" value={grams} onChange={(e) => setGrams(e.target.value)} maxLength={8} />
      {d && g !== null && (
        <Result>
          <bdi>{g} גרם</bdi> ≈ <bdi>{niceQty(gramsToVolume(g, 'cup', d.gPerCup))} כוסות</bdi>
        </Result>
      )}
      <p className="text-sm text-ink-muted">לפי כוס ישראלית של 240 מ״ל. המשקל משתנה לפי אופן המילוי, ולכן זה בקירוב.</p>
    </Card>
  );
}

function Volumes() {
  const [value, setValue] = useState('1');
  const [from, setFrom] = useState<VolumeKey>('cup');
  const v = num(value);
  const ml = v === null ? null : convertVolume(v, from, 'ml');
  const best = ml === null ? null : bestVolume(ml);
  return (
    <Card title="כוסות, כפות וכפיות">
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <TextField label="כמות" inputMode="decimal" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} maxLength={8} />
        <SelectField label="מ־" value={from} onChange={(e) => setFrom(e.target.value as VolumeKey)}>
          {VOLUME_KEYS.map((k) => (
            <option key={k} value={k}>
              {VOLUME_LABELS[k]}
            </option>
          ))}
        </SelectField>
      </div>
      {v !== null && (
        <ul className="grid min-w-0 grid-cols-2 gap-2 text-lg" aria-label="המרות">
          {VOLUME_KEYS.filter((k) => k !== from).map((k) => (
            <li key={k} className="rounded-xl bg-sunken px-3 py-2">
              <bdi>
                {niceQty(convertVolume(v, from, k))} {VOLUME_LABELS[k]}
              </bdi>
            </li>
          ))}
        </ul>
      )}
      {best && (
        <Result>
          הכי נוח למדוד:{' '}
          <bdi>
            {niceQty(best.value)} {VOLUME_LABELS[best.key as VolumeKey] ?? best.key}
          </bdi>
        </Result>
      )}
    </Card>
  );
}

function Temperatures() {
  const [c, setC] = useState('180');
  const [f, setF] = useState('350');
  const cv = num(c);
  const fv = num(f);
  const mark = cv === null ? null : gasMarkForC(cv);
  return (
    <Card title="חום התנור">
      <TextField label="מעלות צלזיוס" inputMode="decimal" dir="ltr" value={c} onChange={(e) => setC(e.target.value)} maxLength={5} />
      {cv !== null && (
        <Result>
          <bdi>{cv}°C</bdi> = <bdi>{ovenRound((cv * 9) / 5 + 32)}°F</bdi>
          {mark && (
            <>
              {' '}
              · גז <bdi>{mark.label}</bdi>
            </>
          )}
        </Result>
      )}
      <TextField label="מעלות פרנהייט" inputMode="decimal" dir="ltr" value={f} onChange={(e) => setF(e.target.value)} maxLength={5} />
      {fv !== null && (
        <Result>
          <bdi>{fv}°F</bdi> = <bdi>{ovenRound(fToC(fv))}°C</bdi>
        </Result>
      )}
      <p className="text-sm text-ink-muted">בתנור עם טורבו (אוורור) מורידים בדרך כלל כ־20 מעלות. למשל גז 4 הוא בערך {cForGasMark(4) ?? ''}°C.</p>
    </Card>
  );
}

type Shape = Pan['shape'];
function PanInputs({ label, shape, setShape, a, setA, b, setB }: { label: string; shape: Shape; setShape: (s: Shape) => void; a: string; setA: (v: string) => void; b: string; setB: (v: string) => void }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-1 text-lg font-bold">{label}</legend>
      <SelectField label="צורה" value={shape} onChange={(e) => setShape(e.target.value as Shape)}>
        <option value="round">עגולה</option>
        <option value="rect">מלבנית</option>
        <option value="square">מרובעת</option>
      </SelectField>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        <TextField label={shape === 'round' ? 'קוטר (ס״מ)' : shape === 'square' ? 'צלע (ס״מ)' : 'רוחב (ס״מ)'} inputMode="decimal" dir="ltr" value={a} onChange={(e) => setA(e.target.value)} maxLength={5} />
        {shape === 'rect' && <TextField label="אורך (ס״מ)" inputMode="decimal" dir="ltr" value={b} onChange={(e) => setB(e.target.value)} maxLength={5} />}
      </div>
    </fieldset>
  );
}

function toPan(shape: Shape, a: string, b: string): Pan | null {
  const x = num(a);
  const y = num(b);
  if (x === null) return null;
  if (shape === 'round') return { shape, diameterCm: x };
  if (shape === 'square') return { shape, sideCm: x };
  return y === null ? null : { shape, widthCm: x, lengthCm: y };
}

function Pans() {
  const [s1, setS1] = useState<Shape>('round');
  const [a1, setA1] = useState('24');
  const [b1, setB1] = useState('');
  const [s2, setS2] = useState<Shape>('rect');
  const [a2, setA2] = useState('20');
  const [b2, setB2] = useState('30');
  const from = toPan(s1, a1, b1);
  const to = toPan(s2, a2, b2);
  const factor = from && to ? panFactor(from, to) : null;
  return (
    <Card title="החלפת תבנית">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <PanInputs label="במתכון" shape={s1} setShape={setS1} a={a1} setA={setA1} b={b1} setB={setB1} />
        <PanInputs label="אצלי" shape={s2} setShape={setS2} a={a2} setA={setA2} b={b2} setB={setB2} />
      </div>
      <Result>{factor ? `הכמויות: ${describeFactor(factor)}` : 'כתבו את המידות של שתי התבניות.'}</Result>
      <p className="text-sm text-ink-muted">לפי יחס השטחים. זמן האפייה משתנה עם גובה הבצק, אז כדאי לבדוק מוקדם.</p>
    </Card>
  );
}

function Eggs() {
  const [count, setCount] = useState('3');
  const [from, setFrom] = useState<EggSize>('L');
  const [to, setTo] = useState<EggSize>('M');
  const c = num(count);
  const r = c === null ? null : convertEggs(c, from, to);
  return (
    <Card title="גודל ביצים">
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
        <TextField label="כמה ביצים במתכון" inputMode="decimal" dir="ltr" value={count} onChange={(e) => setCount(e.target.value)} maxLength={4} />
        <SelectField label="בגודל" value={from} onChange={(e) => setFrom(e.target.value as EggSize)}>
          {EGG_SIZES.map((s) => (
            <option key={s} value={s}>
              {EGG_LABELS[s]}
            </option>
          ))}
        </SelectField>
        <SelectField label="יש לי בגודל" value={to} onChange={(e) => setTo(e.target.value as EggSize)}>
          {EGG_SIZES.map((s) => (
            <option key={s} value={s}>
              {EGG_LABELS[s]}
            </option>
          ))}
        </SelectField>
      </div>
      {r?.rounded != null && (
        <Result>
          צריך <bdi>{niceQty(r.rounded)}</bdi> ביצים {EGG_LABELS[to]}
          {r.note && <span className="block text-base font-normal">{r.note}</span>}
        </Result>
      )}
    </Card>
  );
}

export function CalculatorsPage() {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="font-display text-4xl font-black">מחשבונים למטבח</h1>
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <CupsToGrams />
        <Volumes />
        <Temperatures />
        <Eggs />
        <div className="min-w-0 lg:col-span-2">
          <Pans />
        </div>
      </div>
    </div>
  );
}
