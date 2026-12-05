import { normalizeText } from './normalize';
import type { Kashrut } from './recipe';

// Does an ingredient list hold meat or poultry? A recipe with one must be kashrut 'meat', never 'parve'.
// Pure and token-based: `\b` does not work for Hebrew, so a name is normalised (niqqud, final letters, quotes
// and maqaf/hyphens gone, spaces between words) and each WORD is compared with the lists below. "שוקולד" is never
// a match for "שוק", whatever the letters inside it. A word is also tried without one to three leading prefix
// letters (ו ה ב ל מ כ ש), so "והעוף", "בבשר" and "מהבקר" match. Advisory, like model/diet.ts: it lists what it
// is sure of, and a few traps (flavourings, substitutes, fruit "flesh", fish, eggs, dairy) are excluded on purpose.

/** Words as written; each one is normalised here the same way the ingredient name is. */
const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter(Boolean).map(normalizeText));

// ---- what counts as meat ----

/** Animals, cuts, offal and fats that are meat wherever they stand (Hebrew, then English). */
const STRONG = words(`
  בקר עגל עגלה עגלים טלה טלאים טלאי עוף עופות תרנגול תרנגולת תרנגולים הודו ברווז ברווזים ברוז ברוזים
  אווז אווזים ציפור ציפורים צפור צפורים יונה יונים שליו שליות פרגית פרגיות כרעיים כנפיים שוקיים
  אסאדו אסדו אנטריקוט אנטרקוט אנטריקוטים סינטה שייטל שיטל שייטלים אוסובוקו אוסבוקו ריבאיי בריסקט פיקניה
  שפונדרה אומצה אונטריב בייקון פופקים פופיק קורקבן קורקבנים טחול שמאלץ שמלץ גריבנס
  beef veal lamb mutton chicken chickens turkey duck ducks goose geese meat meatball meatballs
  liver livers gizzard gizzards brisket oxtail kebab kebabs bacon
`);
/** Processed meat products. Excluded after a bun or a sauce word ("לחמניות להמבורגר") and next to a substitute word. */
const PRODUCT = words(`
  קבב קבבים המבורגר המבורגרים בורגר בורגרים נקניק נקניקים נקניקיה נקניקייה נקניקיות נקניקי סלמי פסטרמה
  קורנדביף קורנביף שווארמה שוארמה שאורמה מרגז שניצל שניצלים
  sausage sausages salami pastrami burger burgers hamburger hamburgers hotdog hotdogs shawarma schnitzel schnitzels
`);
/** Cuts and organs that are also words for something else (a fish's tail, an artichoke's heart): dropped when fish or a plant is named too. */
const WEAK = words(`
  כבד כבדי כבדים לבבות צלע צלעות כתף צוואר צווארי צווארים זנב עצמות steak steaks ribs
`);
/** "Meat" itself and "lamb" in a dairy line need their own checks (below). */
const BASAR = words('בשר בשרים');
const KEVES = words('כבש כבשה כבשים');
/** Two-word names: first word, then the next one. */
const PHRASES: readonly (readonly string[])[] = [
  ['ריב', 'איי'],
  ['מעורב', 'ירושלמי'],
  ['bone', 'broth'],
  ['hot', 'dog'],
].map((p) => p.map(normalizeText));

// ---- what makes a line NOT meat ----

/** A meat substitute or a "no meat" label anywhere in the line. */
const SUBSTITUTE = words(`
  טבעוני טבעונית טבעוניים טבעוניות צמחוני צמחונית צמחוניים צמחוניות צמחי צמחית צמחיים צמחיות פרווה פרוה
  טבעול תחליף תחליפי תחליפים
  vegan vegetarian veggie plant plantbased beyond imitation substitute alternative analog analogue mock faux meatless
`);
/** A soy or tofu word right next to the meat word ("שניצל סויה"); far away it is a sauce on real chicken. */
const SUBSTITUTE_NEXT = words('סויה סוייה סוי טופו סייטן soy tofu seitan tempeh');
/** Before the meat word, so everything after it is a flavour, a powder or a seasoning ("בטעם עוף", "אבקת מרק בקר", "תבלין לעוף"). */
const FLAVOUR_BEFORE = words(`
  תבלין תבלינים תיבול תיבולים אבקת אבקה אבקות מרינדה מרינדות בוילון בואיון ניחוח ניחוחות טעם
`);
/** "קוביות מרק" and its kin: a stock cube, not a cut of meat. */
const CUBE = words('קוביות קובית קוביית קובייה קוביה');
const STOCK = words('מרק בוילון בואיון ציר');
/** After the meat word, in English ("chicken flavored bouillon cube", "chicken-free"). */
const FLAVOUR_AFTER = words(`
  flavor flavors flavored flavour flavours flavoured flavoring flavouring seasoning seasonings powder bouillon cube cubes marinade free
`);
/** "without meat": the negation word just before the meat word. */
const NEGATION = words('ללא בלי בלא בלעדי without no');
/** A bun, a wrap or a sauce for a meat product, right before it ("לחמניות להמבורגר"). */
const ACCESSORY_BEFORE = words(`
  לחמניה לחמניות לחמנייה לחמנית לחמניית פיתה פיתות לאפה לאפות לחם באן באנס בצק חמוצים רוטב ממרח
`);
const ACCESSORY_AFTER = words('bun buns sauce');
const EGG_BEFORE = words('ביצי ביצת'); // "ביצי שליו" (Hebrew: the egg word comes first)
const EGG_AFTER = words('egg eggs'); // "duck eggs"
const FILLER = words('של');
/** Fish, seafood and plants whose name a weak cut word shares ("זנב לובסטר", "לבבות ארטישוק", "salmon steak"). */
const NOT_MEAT_CONTEXT = words(`
  דג דגים דגה סלמון טונה אמנון לוקוס דניס בורי קרפיון מושט פורל הרינג סרדין סרדינים אנשובי בקלה מקרל שרימפס סרטן סרטנים
  לובסטר קלמרי דיונון תמנון צדפות מולים ארטישוק ארטישוקים דקל חסה סלרי כרוב כרובית פטריות פורטובלו חציל
  fish salmon tuna cod halibut shrimp lobster crab swordfish tilapia cauliflower portobello mushroom eggplant aubergine celery rhubarb artichoke lettuce
`);
/** After "בשר": the flesh of a fruit, a vegetable or seafood, not meat. */
const BASAR_NEXT = words(`
  קוקוס אבוקדו דלעת לימון תפוז פרי פירות ירק ירקות עגבניה עגבניות ענבים מנגו בננה תמר תמרים שזיף שזיפים אפרסק אגס תפוח רימון קישוא
  חציל בטטה גמבה פלפל מלון אבטיח דג דגים סרטן סרטנים לובסטר שרימפס צדפות
`);
const SCHNITZEL = words('שניצל שניצלים');
/** After "שניצל": a fish or vegetable schnitzel. */
const SCHNITZEL_NEXT = words(`
  דג דגים סלמון חציל כרובית קולורבי ירקות פטריות גזר קישואים קישוא סלק דלעת בטטה תירס תפוח תפוחי אדמה עדשים חומוס גבינה
`);
/** A lamb word in a line that names dairy is a sheep's-milk product. */
const DAIRY = words('חלב גבינה גבינת גבינות יוגורט לבן לבנה חמאה שמנת פטה ריקוטה קפיר זבדה milk cheese yogurt yoghurt');
const MEAT_FREE_NEXT = words('free substitute alternative analog analogue replacement');

// ---- matching ----

const PREFIX = 'והבלמכש';
const HEBREW = /^[א-ת]/;

/** The word, and the word without 1 to 3 leading prefix letters (at least two letters stay). Latin words are only themselves. */
function formsOf(token: string): string[] {
  const out = [token];
  if (!HEBREW.test(token)) return out;
  let w = token;
  for (let i = 0; i < 3 && w.length >= 3 && PREFIX.includes(w.charAt(0)); i++) {
    w = w.slice(1);
    out.push(w);
  }
  return out;
}

const hasAny = (forms: readonly string[], set: ReadonlySet<string>) => forms.some((f) => set.has(f));

/** Does this ingredient name (as typed: "500 גרם פרגיות", "והעוף", "chicken thighs") name meat or poultry? */
export function isMeatIngredient(name: string): boolean {
  const norm = normalizeText(name);
  if (!norm) return false;
  const tokens = norm.split(' ').filter(Boolean);
  const forms = tokens.map(formsOf);
  const n = tokens.length;
  const at = (set: ReadonlySet<string>, i: number) => i >= 0 && i < n && hasAny(forms[i] ?? [], set);

  // A substitute label anywhere ("טבעול שניצל", "plant-based burger").
  for (let i = 0; i < n; i++) if (at(SUBSTITUTE, i)) return false;

  /** Every reason this word at `i` is not meat. `kind` says which lists apply. */
  const excluded = (i: number, kind: 'strong' | 'product' | 'weak' | 'basar' | 'keves' | 'phrase', span = 1): boolean => {
    const last = i + span - 1;
    // A flavour/powder/seasoning word before it ("אבקת מרק בקר", "בטעם עוף", "קוביות מרק עוף").
    for (let k = 0; k < i; k++) {
      if (at(FLAVOUR_BEFORE, k)) return true;
      if (at(CUBE, k) && at(STOCK, k + 1) && i > k + 1) return true;
    }
    // "without meat": a negation word within two words before it.
    for (let k = Math.max(0, i - 2); k < i; k++) if (at(NEGATION, k)) return true;
    // English flavour words after it, in the next three words.
    for (let k = last + 1; k <= Math.min(n - 1, last + 3); k++) if (at(FLAVOUR_AFTER, k)) return true;
    // Soy/tofu right beside it.
    if (at(SUBSTITUTE_NEXT, i - 1) || at(SUBSTITUTE_NEXT, last + 1)) return true;
    // "meat free", "meat substitute".
    if (at(MEAT_FREE_NEXT, last + 1) && kind !== 'product') return true;
    // An egg of the bird, not the bird: "ביצי שליו", "duck eggs".
    if (at(EGG_BEFORE, i - 1) || at(EGG_AFTER, last + 1)) return true;
    if (kind === 'product') {
      // "לחמניות להמבורגר", "רוטב שווארמה", "burger buns".
      if (at(ACCESSORY_BEFORE, i - 1) || (at(FILLER, i - 1) && at(ACCESSORY_BEFORE, i - 2))) return true;
      if (at(ACCESSORY_AFTER, last + 1)) return true;
      // "שניצל דגים", "שניצל כרובית".
      if (at(SCHNITZEL_NEXT, last + 1) && at(SCHNITZEL, i)) return true;
    }
    if (kind === 'weak') {
      for (let k = 0; k < n; k++) if (k !== i && at(NOT_MEAT_CONTEXT, k)) return true;
    }
    if (kind === 'basar' && at(BASAR_NEXT, last + 1)) return true;
    if (kind === 'keves') {
      for (let k = 0; k < n; k++) if (k !== i && at(DAIRY, k)) return true;
    }
    return false;
  };

  for (let i = 0; i < n; i++) {
    const f = forms[i] ?? [];
    for (const p of PHRASES) {
      if (p.length > 0 && f.includes(p[0] ?? '') && p.slice(1).every((w, j) => tokens[i + 1 + j] === w) && !excluded(i, 'phrase', p.length)) return true;
    }
    if (hasAny(f, STRONG) && !excluded(i, 'strong')) return true;
    if (hasAny(f, PRODUCT) && !excluded(i, 'product')) return true;
    if (hasAny(f, WEAK) && !excluded(i, 'weak')) return true;
    if (hasAny(f, BASAR) && !excluded(i, 'basar')) return true;
    if (hasAny(f, KEVES) && !excluded(i, 'keves')) return true;
  }
  return false;
}

interface HasItems<T> {
  items: readonly T[];
}

/** The items (of the ingredient groups, or of the editor's form groups) whose name holds meat or poultry, in order. */
export function findMeatItems<T extends { name: string }>(groups: readonly HasItems<T>[]): T[] {
  return groups.flatMap((g) => g.items.filter((i) => isMeatIngredient(i.name)));
}

/** The names (trimmed, once each) of the ingredients that are meat or poultry: "פרגיות", "חזה עוף". Empty when there are none. */
export function findMeatIngredients(groups: readonly HasItems<{ name: string }>[]): string[] {
  const out: string[] = [];
  for (const item of findMeatItems(groups)) {
    const name = item.name.trim();
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

// ---- the rule and its texts ----

/** A recipe with meat is 'meat'. 'parve' and an empty field become 'meat'; 'dairy' is left alone (the editor warns); 'meat' stays. */
export function kashrutAfterMeat(kashrut: Kashrut | null, meatNames: readonly string[]): Kashrut | null {
  if (meatNames.length === 0) return kashrut;
  return kashrut === null || kashrut === 'parve' ? 'meat' : kashrut;
}

const NAME_MAX = 40;
const shown = (name: string) => (name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name);

/** "פרגיות", "פרגיות, חזה עוף", or the first three and the count of the rest. */
function nameList(names: readonly string[]): string {
  const head = names.slice(0, 3).map(shown).join(', ');
  return names.length > 3 ? `${head} ועוד ${names.length - 3}` : head;
}

/** The note beside the kashrut choice when it was set to 'meat' for the person. */
export function kashrutAutoNote(meatNames: readonly string[]): string {
  return `סומן בשרי כי יש: ${nameList(meatNames)}`;
}

/** The warning when the recipe holds meat but is marked parve, dairy or nothing; null when there is nothing to say. Never blocks saving. */
export function kashrutMeatWarning(kashrut: Kashrut | null, meatNames: readonly string[]): string | null {
  if (meatNames.length === 0 || kashrut === 'meat') return null;
  const base = `יש במתכון רכיב בשרי: ${nameList(meatNames)}`;
  return kashrut === 'dairy' ? `${base}. בשר וחלב לא מתאימים יחד.` : base;
}
