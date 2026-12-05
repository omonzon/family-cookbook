// Phase 0 demo shapes. They mirror PLAN.md §6 (option lists by ID, never by label) but are not the
// Firestore schema yet; Phase 2 replaces them with Zod schemas.

export interface OptionItem {
  id: string;
  label: string;
  /** Stable key for values the code must recognise (PLAN.md §13א). Never compare labels. */
  systemKey?: string;
}

export interface Ingredient {
  id: string;
  qty: number | null;
  unitId: string | null;
  name: string;
  note?: string;
}

export interface IngredientGroup {
  id: string;
  title: string;
  items: Ingredient[];
}

export interface Step {
  id: string;
  text: string;
}

export interface DemoImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

export interface Recipe {
  id: string;
  title: string;
  story: string;
  fromPerson: string;
  kashrutId: string | null;
  courseIds: string[];
  servings: number | null;
  prepMin: number | null;
  cookMin: number | null;
  cover: DemoImage | null;
  ingredientGroups: IngredientGroup[];
  steps: Step[];
}
