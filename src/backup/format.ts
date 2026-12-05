import { sanitizeLayout, readLayout, type RecipeLayout } from '../model/layout';
import { LIST_IDS, SYSTEM_KEY_RE, type ListId } from '../model/options';
import { ID_RE, LIMITS, imageIdsOf, parseRecipe, type RecipeContent, type Source } from '../model/recipe';
import { RecipeContentSchema } from '../model/recipeSchema';
import { z } from '../model/z';
import { WEEK_ID_RE, readStoredPlan } from '../planner/week';
import { contentForVersion } from '../versions/diff';

// The family backup file (Phase 7 item 5): export everything a family has as plain JSON, and
// import it into a NEW family after a dry-run check. Pure (no Firestore); the editor/settings chunk.

export const BACKUP_FORMAT = 'family-cookbook-backup';
export const BACKUP_SCHEMA_VERSION = 1;
/** Recipe documents this app can read (src/model/recipe.ts → RECIPE_SCHEMA_VERSION). */
const RECIPE_SCHEMA_MAX = 2;

export interface DocDump {
  id: string;
  data: Record<string, unknown>;
}
export interface FamilyBackup {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  family: DocDump;
  members: DocDump[];
  /** `ratings`: the family's star ratings (one per member, id = uid); absent in older backups. */
  recipes: (DocDump & { madeIt: DocDump[]; comments: DocDump[]; ratings?: DocDump[] })[];
  options: (DocDump & { items: DocDump[] })[];
  plans: DocDump[];
  shoppingLists: (DocDump & { items: DocDump[] })[];
  favorites: DocDump | null;
}

/** Firestore values → JSON: Timestamps become { __ts: ISO }; everything else as is. */
export function toPlain(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (typeof (v as { toDate?: unknown }).toDate === 'function') return { __ts: (v as { toDate: () => Date }).toDate().toISOString() };
  if (Array.isArray(v)) return v.map(toPlain);
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, toPlain(x)]));
}

export function cloudinaryIdsOf(b: FamilyBackup): string[] {
  const ids = new Set<string>();
  for (const r of b.recipes) {
    for (const id of imageIdsOf(parseRecipe(r.id, r.data))) ids.add(id);
    for (const m of r.madeIt) if (typeof m.data.imageId === 'string') ids.add(m.data.imageId);
  }
  return [...ids];
}

// ---- validation (dry run) ----

const Id = z.string().regex(ID_RE);
const Dump = z.object({ id: Id, data: z.record(z.string(), z.unknown()) });
const BackupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.string().max(40),
  family: Dump,
  members: z.array(Dump).max(500),
  recipes: z.array(Dump.extend({ madeIt: z.array(Dump).max(5000), comments: z.array(Dump).max(5000), ratings: z.array(Dump).max(500).optional() })).max(5000),
  options: z.array(Dump.extend({ items: z.array(Dump).max(1000) })).max(20),
  plans: z.array(Dump).max(1000),
  shoppingLists: z.array(Dump.extend({ items: z.array(Dump).max(1000) })).max(500),
  favorites: Dump.nullable(),
});

export interface ImportSummary {
  familyName: string;
  recipes: number;
  versions: number;
  trashSkipped: number;
  optionItems: number;
  plans: number;
  shoppingLists: number;
  shoppingItems: number;
  madeItSkipped: number;
  commentsSkipped: number;
  /** Star ratings are each member's own, so (like "הכנתי את זה") they are not restored. */
  ratingsSkipped: number;
  photosNotCopied: number;
  /** Titles of recipes that would be refused (they are left out of the import). */
  invalidRecipes: string[];
}

export type Validation = { ok: true; backup: FamilyBackup; summary: ImportSummary } | { ok: false; errors: string[] };

const isLive = (d: Record<string, unknown>) => d.deletedAt === null || d.deletedAt === undefined;
function recipeOk(r: DocDump): boolean {
  const sv = r.data.schemaVersion;
  if (typeof sv === 'number' && sv > RECIPE_SCHEMA_MAX) return false;
  return RecipeContentSchema.safeParse(contentForVersion(parseRecipe(r.id, r.data))).success;
}

export function validateBackup(raw: unknown): Validation {
  const parsed = BackupSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: ['הקובץ אינו גיבוי של ספר המתכונים, או שהוא פגום.', ...parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`)] };
  }
  const b = parsed.data as FamilyBackup;
  if (b.schemaVersion > BACKUP_SCHEMA_VERSION) return { ok: false, errors: ['הגיבוי נוצר בגרסה חדשה יותר של האפליקציה. עדכנו את האפליקציה ונסו שוב.'] };
  const name = typeof b.family.data.name === 'string' ? b.family.data.name : '';
  const live = b.recipes.filter((r) => isLive(r.data));
  const invalid = live.filter((r) => !recipeOk(r));
  const valid = live.filter((r) => recipeOk(r));
  const ids = new Set(valid.map((r) => r.id));
  return {
    ok: true,
    backup: b,
    summary: {
      familyName: name,
      recipes: valid.length,
      versions: valid.filter((r) => typeof r.data.parentRecipeId === 'string' && ids.has(r.data.parentRecipeId)).length,
      trashSkipped: b.recipes.length - live.length,
      optionItems: b.options.filter((o) => (LIST_IDS as readonly string[]).includes(o.id)).reduce((n, o) => n + o.items.length, 0),
      plans: b.plans.filter((p) => WEEK_ID_RE.test(p.id)).length,
      shoppingLists: b.shoppingLists.length,
      shoppingItems: b.shoppingLists.reduce((n, l) => n + l.items.length, 0),
      madeItSkipped: b.recipes.reduce((n, r) => n + r.madeIt.length, 0),
      commentsSkipped: b.recipes.reduce((n, r) => n + r.comments.length, 0),
      ratingsSkipped: b.recipes.reduce((n, r) => n + (r.ratings?.length ?? 0), 0),
      photosNotCopied: cloudinaryIdsOf(b).length,
      invalidRecipes: invalid.map((r) => (typeof r.data.title === 'string' && r.data.title.trim() ? r.data.title : '(ללא שם)')),
    },
  };
}

// ---- the import plan ----

export interface PlannedRecipe {
  id: string;
  content: RecipeContent;
  layout: RecipeLayout | null;
  parentRecipeId: string | null;
  versionLabel: string;
  /** null = hand-typed (MANUAL_SOURCE); otherwise the import credit, re-attributed on save. */
  source: Omit<Source, 'importedAt' | 'importedBy'> | null;
}
export interface PlannedOption {
  id: string;
  label: string;
  normLabel: string;
  order: number;
  systemKey: string | null;
  archived: boolean;
}
export interface PlannedListItem {
  id: string;
  name: string;
  qty: number | null;
  unitId: string | null;
  aisleId: string | null;
  checked: boolean;
  fromRecipeIds: string[];
}
export interface ImportPlan {
  familyName: string;
  kitniyotOnPassover: boolean;
  optionLists: { listId: ListId; items: PlannedOption[] }[];
  originals: PlannedRecipe[];
  versions: PlannedRecipe[];
  plans: { weekId: string; version: 1 | 2; slots: Record<string, string[]> }[];
  shoppingLists: { id: string; name: string; items: PlannedListItem[] }[];
  favorites: string[];
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null);

export function planImport(b: FamilyBackup): ImportPlan {
  const live = b.recipes.filter((r) => isLive(r.data) && recipeOk(r));
  const ids = new Set(live.map((r) => r.id));
  const planned: PlannedRecipe[] = live.map((r) => {
    const rec = parseRecipe(r.id, r.data);
    const content = contentForVersion(rec);
    const { importedAt: _at, importedBy: _by, ...credit } = rec.source;
    void _at;
    void _by;
    const manual = rec.source.kind === 'manual' && rec.source.originalText === undefined;
    const layout = readLayout(r.data.layout);
    return {
      id: r.id,
      content,
      layout: layout ? sanitizeLayout(layout, content) : null,
      parentRecipeId: rec.parentRecipeId && ids.has(rec.parentRecipeId) && rec.parentRecipeId !== r.id ? rec.parentRecipeId : null,
      versionLabel: rec.versionLabel.slice(0, LIMITS.versionLabel),
      source: manual ? null : credit,
    };
  });
  const keep = (list: unknown) => (Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && ids.has(x)) : []);
  return {
    familyName: str(b.family.data.name, 'הספר המשוחזר').slice(0, 60),
    kitniyotOnPassover: b.family.data.kitniyotOnPassover === true,
    optionLists: b.options
      .filter((o): o is typeof o & { id: ListId } => (LIST_IDS as readonly string[]).includes(o.id))
      .map((o) => ({
        listId: o.id,
        items: o.items
          .filter((i) => typeof i.data.label === 'string' && i.data.label.trim())
          .map((i) => ({
            id: i.id,
            label: str(i.data.label).slice(0, 40),
            normLabel: str(i.data.normLabel, str(i.data.label)).slice(0, 80) || str(i.data.label).slice(0, 40),
            order: typeof i.data.order === 'number' ? i.data.order : 0,
            systemKey: typeof i.data.systemKey === 'string' && SYSTEM_KEY_RE.test(i.data.systemKey) ? i.data.systemKey : null,
            archived: i.data.archived === true,
          })),
      })),
    originals: planned.filter((r) => !r.parentRecipeId),
    versions: planned.filter((r) => r.parentRecipeId),
    // A plan keeps its own version: a v2 week's meal ids are the restored meal items' ids (option
    // items keep their ids), and a v1 week is migrated by the app on its first edit (1113b).
    plans: b.plans
      .filter((p) => WEEK_ID_RE.test(p.id))
      .map((p) => {
        const stored = readStoredPlan(p.data);
        const out: Record<string, string[]> = {};
        for (const [k, list] of Object.entries(stored.slots)) {
          const kept = keep(list);
          if (kept.length) out[k] = kept;
        }
        return { weekId: p.id, version: stored.version, slots: out };
      }),
    shoppingLists: b.shoppingLists.map((l) => ({
      id: l.id,
      name: str(l.data.name, 'רשימה').slice(0, 60) || 'רשימה',
      items: l.items
        .filter((i) => typeof i.data.name === 'string' && i.data.name.trim())
        .slice(0, 300)
        .map((i) => ({
          id: i.id,
          name: str(i.data.name).slice(0, 120),
          qty: typeof i.data.qty === 'number' && i.data.qty >= 0 && i.data.qty <= 100000 ? i.data.qty : null,
          unitId: strOrNull(i.data.unitId),
          aisleId: strOrNull(i.data.aisleId),
          checked: i.data.checked === true,
          fromRecipeIds: keep(i.data.fromRecipeIds).slice(0, 20),
        })),
    })),
    favorites: keep(b.favorites?.data.recipeIds).slice(0, 500),
  };
}
