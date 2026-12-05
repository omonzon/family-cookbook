import type { Comment, MadeIt } from '../community/model';
import type { Family, Member } from '../families/api';
import { LIST_IDS } from '../model/options';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import type { UserProfile } from '../prefs/profileStore';

const PREFIX = 'cookbook.snap.v1:';
const MAX_COMMUNITY_RECIPES = 40;

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(`${PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Quota exceeded or private mode: ignore silently.
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(`${PREFIX}${key}`);
  } catch {
    // Ignore storage errors.
  }
}

function reviveDate(v: unknown): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

// ---- Profile (users/{uid}) ----

export function readCachedProfile(uid: string): UserProfile | null {
  return readJson<UserProfile>(`profile:${uid}`);
}

export function writeCachedProfile(uid: string, profile: UserProfile): void {
  writeJson(`profile:${uid}`, profile);
}

// ---- Memberships & Families ----

export function readCachedMemberships(uid: string): Member[] | null {
  const list = readJson<Member[]>(`memberships:${uid}`);
  return Array.isArray(list) ? list : null;
}

export function writeCachedMemberships(uid: string, members: readonly Member[]): void {
  writeJson(`memberships:${uid}`, members);
}

export function readCachedFamily(familyId: string): Family | null {
  const f = readJson<Family>(`family:${familyId}`);
  return f && typeof f.id === 'string' && typeof f.name === 'string' ? f : null;
}

export function writeCachedFamily(family: Family): void {
  writeJson(`family:${family.id}`, family);
}

export function readCachedFamilies(ids: readonly string[]): Family[] | null {
  if (ids.length === 0) return [];
  const out: Family[] = [];
  for (const id of ids) {
    const f = readCachedFamily(id);
    if (!f) return null;
    out.push(f);
  }
  out.sort((a, b) => a.name.localeCompare(b.name, 'he'));
  return out;
}

// ---- OptionLists (categories, units, etc.) ----

export function readCachedOptions(familyId: string): OptionLists | null {
  const o = readJson<OptionLists>(`options:${familyId}`);
  // Every list must be there: a snapshot from before a list existed (1113b: "meal") is re-read.
  return o && typeof o === 'object' && LIST_IDS.every((l) => Array.isArray((o as Partial<OptionLists>)[l])) ? o : null;
}

export function writeCachedOptions(familyId: string, opts: OptionLists): void {
  writeJson(`options:${familyId}`, opts);
}

export function clearCachedOptions(familyId: string): void {
  removeKey(`options:${familyId}`);
}

// ---- Recipes ----

const RECIPE_WRITE_DEBOUNCE_MS = 300;
const memoryRecipes = new Map<string, Recipe[]>();
const recipeWriteTimers = new Map<string, ReturnType<typeof setTimeout>>();
const writtenRecipeFamilies = new Set<string>();

function reviveRecipe(r: Recipe): Recipe {
  return {
    ...r,
    createdAt: reviveDate(r.createdAt),
    updatedAt: reviveDate(r.updatedAt),
    deletedAt: reviveDate(r.deletedAt),
  };
}

export function readCachedRecipes(familyId: string): Recipe[] | null {
  if (recipeWriteTimers.has(familyId)) {
    const mem = memoryRecipes.get(familyId);
    if (mem) return (JSON.parse(JSON.stringify(mem)) as Recipe[]).map(reviveRecipe);
  }
  const list = readJson<Recipe[]>(`recipes:${familyId}`);
  if (!Array.isArray(list)) return null;
  return list.map(reviveRecipe);
}

export function writeCachedRecipes(familyId: string, recipes: readonly Recipe[]): void {
  const copy = [...recipes];
  memoryRecipes.set(familyId, copy);

  const pending = recipeWriteTimers.get(familyId);
  if (pending !== undefined) {
    clearTimeout(pending);
    recipeWriteTimers.delete(familyId);
  }

  if (!writtenRecipeFamilies.has(familyId)) {
    writtenRecipeFamilies.add(familyId);
    writeJson(`recipes:${familyId}`, copy);
    return;
  }

  const timer = setTimeout(() => {
    recipeWriteTimers.delete(familyId);
    const latest = memoryRecipes.get(familyId);
    if (latest) {
      writeJson(`recipes:${familyId}`, latest);
    }
  }, RECIPE_WRITE_DEBOUNCE_MS);
  recipeWriteTimers.set(familyId, timer);
}

export function flushCachedRecipes(): void {
  for (const [familyId, timer] of recipeWriteTimers.entries()) {
    clearTimeout(timer);
    const latest = memoryRecipes.get(familyId);
    if (latest) {
      writeJson(`recipes:${familyId}`, latest);
    }
  }
  recipeWriteTimers.clear();
}

// ---- Favorites & Recipe Community (madeIt, comments) ----

export function readCachedFavorites(familyId: string, uid: string): string[] | null {
  const list = readJson<string[]>(`fav:${familyId}:${uid}`);
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : null;
}

export function writeCachedFavorites(familyId: string, uid: string, ids: readonly string[]): void {
  writeJson(`fav:${familyId}:${uid}`, ids);
}

function pruneCommunityIndex(indexKey: string, nextRecipeId: string): void {
  const current = readJson<string[]>(indexKey) ?? [];
  const updated = [nextRecipeId, ...current.filter((id) => id !== nextRecipeId)];
  const evicted = updated.slice(MAX_COMMUNITY_RECIPES);
  for (const id of evicted) {
    removeKey(`${indexKey}:${id}`);
  }
  writeJson(indexKey, updated.slice(0, MAX_COMMUNITY_RECIPES));
}

export function readCachedMadeIt(familyId: string, recipeId: string): MadeIt[] | null {
  const list = readJson<MadeIt[]>(`madeIt:${familyId}:${recipeId}`);
  if (!Array.isArray(list)) return null;
  return list.map((m) => ({ ...m, createdAt: reviveDate(m.createdAt) }));
}

export function writeCachedMadeIt(familyId: string, recipeId: string, list: readonly MadeIt[]): void {
  pruneCommunityIndex(`madeItIdx:${familyId}`, recipeId);
  writeJson(`madeIt:${familyId}:${recipeId}`, list);
}

export function readCachedComments(familyId: string, recipeId: string): Comment[] | null {
  const list = readJson<Comment[]>(`comments:${familyId}:${recipeId}`);
  if (!Array.isArray(list)) return null;
  return list.map((c) => ({
    ...c,
    createdAt: reviveDate(c.createdAt),
    editedAt: reviveDate(c.editedAt),
  }));
}

export function writeCachedComments(familyId: string, recipeId: string, list: readonly Comment[]): void {
  pruneCommunityIndex(`commentsIdx:${familyId}`, recipeId);
  writeJson(`comments:${familyId}:${recipeId}`, list);
}

// ---- Cleanup on sign-out / account deletion ----

export function clearLocalSnapshots(): void {
  for (const timer of recipeWriteTimers.values()) {
    clearTimeout(timer);
  }
  recipeWriteTimers.clear();
  memoryRecipes.clear();
  writtenRecipeFamilies.clear();
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {
    // Ignore storage errors.
  }
}

