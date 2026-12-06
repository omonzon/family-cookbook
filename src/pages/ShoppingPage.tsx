import type { User } from 'firebase/auth';
import { ArrowRight, Copy, ExternalLink, ListPlus, Plus, Share2, ShoppingBag, ShoppingCart, Trash2, X } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { niceQty } from '../calc/fractions';
import { isCountUnitKey } from '../calc/units';
import { Loading } from '../components/states';
import { Button, Notice, SelectField, TextField } from '../components/ui';
import type { Recipe } from '../model/recipe';
import { labelOf, type OptionLists } from '../options/hooks';
import { PriceComparison } from '../prices/PriceComparison';
import { forceNavigate } from '../router';
import { addManualItem, addRecipes, createList, deleteItems, deleteList, setChecked, useShoppingItems, useShoppingLists, type ShoppingList } from '../shopping/api';
import { SHOPPING_LIMITS, groupByAisle, type ShoppingItem } from '../shopping/merge';
import { formatShoppingListForWhatsApp, openShoppingWhatsAppShare } from '../shopping/shareShopping';
import { ORDER_CHAINS, chainSearchUrl, chainSite, hasSearch, orderInstructions, orderListText, readOrderChain, writeOrderChain, type OrderChainId } from '../shopping/onlineOrder';
import { AMOUNTS_MODES, formatPackages, readAmountsMode, toPackages, writeAmountsMode, type AmountsMode } from '../shopping/packages';
import { SHOPPING_SORTS, groupByRecipe, readShoppingSort, recipeStrip, sortAlphabetical, sortRecent, writeShoppingSort, type ShoppingSort } from '../shopping/sort';

// Shopping lists (PLAN.md §4 item 10, Phase 6): from one or more recipes (scaled by servings and
// merged), sorted by the family's aisles, live between family members, and usable offline (the
// Firestore cache applies changes at once and syncs later). Viewers may tick "already have it".

interface Props {
  user: User;
  familyId: string;
  recipes: Recipe[];
  options: OptionLists;
  canEdit: boolean;
  listId: string | null;
  addRecipeId: string | null;
}

const DEFAULT_LIST_NAME = 'רשימת קניות';

export function ShoppingPage(props: Props) {
  const lists = useShoppingLists(props.familyId);
  if (lists.status === 'error') return <Notice tone="error">{dataErrorMessage(lists.error)}</Notice>;
  if (lists.status !== 'ready') return <Loading />;
  const current = lists.data.find((l) => l.id === props.listId) ?? lists.data[0] ?? null;
  return <ShoppingLists {...props} lists={lists.data} current={current} />;
}

function ShoppingLists({ user, familyId, recipes, options, canEdit, addRecipeId, lists, current }: Props & { lists: ShoppingList[]; current: ShoppingList | null }) {
  const items = useShoppingItems(familyId, current?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loaded = current === null || items.status === 'ready';
  const list = items.status === 'ready' ? items.data : [];
  const fail = (e: unknown) => setError(dataErrorMessage(e));

  function newList(ev: FormEvent) {
    ev.preventDefault();
    if (!newName.trim()) return;
    const { id, done } = createList(user, familyId, newName);
    done.catch(fail);
    setNewName('');
    forceNavigate(`#/shopping/${id}`);
  }

  function removeList() {
    if (!current) return;
    deleteList(familyId, current.id, list).catch(fail);
    setConfirmDelete(false);
    forceNavigate('#/shopping');
  }

  const open = list.filter((i) => !i.checked);
  const have = list.filter((i) => i.checked).sort((a, b) => a.name.localeCompare(b.name, 'he'));
  const titles = new Map(recipes.map((r) => [r.id, r.title]));
  const titleOf = (id: string) => titles.get(id) ?? null;
  const strip = recipeStrip(open, titleOf);
  const [sort, setSort] = useState<ShoppingSort>(readShoppingSort);
  const chooseSort = (s: ShoppingSort) => {
    setSort(s);
    writeShoppingSort(s);
  };
  const [amounts, setAmounts] = useState<AmountsMode>(readAmountsMode);
  const chooseAmounts = (m: AmountsMode) => {
    setAmounts(m);
    writeAmountsMode(m);
  };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="flex items-center gap-2 font-display text-4xl font-black break-words">
        <ShoppingCart aria-hidden="true" className="size-8 shrink-0 text-accent-strong" />
        {current ? current.name : 'רשימת קניות'}
      </h1>
      {error && <Notice tone="error">{error}</Notice>}
      {status && <Notice tone="success">{status}</Notice>}

      {lists.length > 1 && current && (
        <div className="max-w-sm">
          <SelectField label="רשימה" value={current.id} onChange={(e) => forceNavigate(`#/shopping/${e.target.value}`)}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </SelectField>
        </div>
      )}

      {!current && !canEdit && <Notice>אין עדיין רשימת קניות. מי שעורך את הספר יכול ליצור אחת.</Notice>}

      {canEdit && (
        <AddFromRecipes
          key={`${current?.id ?? 'none'}-${addRecipeId ?? ''}`}
          user={user}
          familyId={familyId}
          recipes={recipes}
          options={options}
          current={current}
          existing={list}
          ready={loaded}
          preselect={addRecipeId}
          onDone={(msg, listId) => {
            setStatus(msg);
            if (!current || listId !== current.id) forceNavigate(`#/shopping/${listId}`);
          }}
          onError={fail}
        />
      )}

      {current && !loaded && <Loading />}
      {current && loaded && (
        <section aria-labelledby="items-h" className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <h2 id="items-h" className="text-2xl font-bold">
              מה צריך לקנות
            </h2>
            {open.length > 0 && (
              <Button type="button" onClick={() => openShoppingWhatsAppShare(formatShoppingListForWhatsApp(current.name, open, options, `${window.location.origin}/#/shopping/${current.id}`))} data-testid="share-shopping-whatsapp">
                <Share2 aria-hidden="true" className="size-5 shrink-0" />
                שיתוף ב-WhatsApp
              </Button>
            )}
          </div>
          {canEdit && <ManualAdd user={user} familyId={familyId} listId={current.id} options={options} full={list.length >= SHOPPING_LIMITS.items} onError={fail} />}
          {strip.length > 0 && (
            <nav aria-label="המתכונים שברשימה" data-testid="shopping-recipes">
              <ul className="flex min-w-0 gap-2 overflow-x-auto pb-1">
                {strip.map((r) => (
                  <li key={r.id} className="shrink-0">
                    <a href={`#/recipe/${r.id}`} className="inline-flex min-h-11 max-w-[16rem] items-center truncate rounded-full border border-line bg-surface px-4 font-semibold text-ink hover:text-accent-strong">
                      {r.title}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          {open.length > 0 && (
            <div className="flex min-w-0 flex-wrap gap-3">
              <div className="min-w-0 max-w-xs flex-1">
                <SelectField label="סידור הרשימה" value={sort} onChange={(e) => chooseSort(e.target.value as ShoppingSort)} data-testid="shopping-sort">
                  {SHOPPING_SORTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </SelectField>
              </div>
              <div className="min-w-0 max-w-xs flex-1">
                <SelectField label="הצגת כמויות" value={amounts} onChange={(e) => chooseAmounts(e.target.value as AmountsMode)} data-testid="shopping-amounts">
                  {AMOUNTS_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>
          )}
          {open.length > 0 && <OnlineOrder items={groupByAisle(open, options.aisle).flatMap((g) => g.items)} options={options} amounts={amounts} />}
          {open.length === 0 ? (
            <p className="text-ink-muted">{list.length ? 'הכל מסומן. אפשר לנקות את המסומנים.' : 'הרשימה ריקה.'}</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-4" data-testid="shopping-open">
              {sort === 'recipe'
                ? groupByRecipe(open, titleOf).map((g) => (
                    <ItemGroup key={g.recipeId ?? g.title} label={g.title}>
                      {g.items.map(({ item: it, alsoIn }) => (
                        <ItemRow key={it.id} item={it} alsoIn={alsoIn} familyId={familyId} listId={current.id} options={options} amounts={amounts} canEdit={canEdit} onError={fail} />
                      ))}
                    </ItemGroup>
                  ))
                : sort === 'az' || sort === 'recent'
                  ? (
                      <ItemGroup label={sort === 'az' ? 'א–ת' : 'נוספו לאחרונה'}>
                        {(sort === 'az' ? sortAlphabetical(open) : sortRecent(open)).map((it) => (
                          <ItemRow key={it.id} item={it} familyId={familyId} listId={current.id} options={options} amounts={amounts} canEdit={canEdit} onError={fail} />
                        ))}
                      </ItemGroup>
                    )
                  : groupByAisle(open, options.aisle).map((g) => {
                      const label = (g.aisleId && labelOf(options.aisle, g.aisleId)) || 'בלי מחלקה';
                      return (
                        <ItemGroup key={g.aisleId ?? 'none'} label={label}>
                          {g.items.map((it) => (
                            <ItemRow key={it.id} item={it} familyId={familyId} listId={current.id} options={options} amounts={amounts} canEdit={canEdit} onError={fail} />
                          ))}
                        </ItemGroup>
                      );
                    })}
            </div>
          )}
          {open.length > 0 && <PriceComparison items={groupByAisle(open, options.aisle).flatMap((g) => g.items)} units={options.unit} />}
          {have.length > 0 && (
            <section aria-labelledby="have-h" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-sunken p-4" data-testid="shopping-have">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                <h3 id="have-h" className="text-lg font-bold">
                  כבר יש / נקנה ({have.length})
                </h3>
                {canEdit && (
                  <Button onClick={() => deleteItems(familyId, current.id, have).catch(fail)}>
                    <Trash2 aria-hidden="true" className="size-5" />
                    ניקוי המסומנים
                  </Button>
                )}
              </div>
              <ul className="flex min-w-0 flex-col">
                {have.map((it) => (
                  <ItemRow key={it.id} item={it} familyId={familyId} listId={current.id} options={options} amounts={amounts} canEdit={canEdit} onError={fail} />
                ))}
              </ul>
            </section>
          )}
        </section>
      )}

      {canEdit && (
        <section aria-labelledby="lists-h" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
          <h2 id="lists-h" className="text-xl font-bold">
            רשימות
          </h2>
          <form onSubmit={newList} className="flex min-w-0 flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <TextField label="שם לרשימה חדשה" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={SHOPPING_LIMITS.name} placeholder="למשל: קניות לחג" />
            </div>
            <Button type="submit" disabled={!newName.trim()}>
              <ListPlus aria-hidden="true" className="size-5" />
              רשימה חדשה
            </Button>
          </form>
          {current &&
            (confirmDelete ? (
              <div role="group" aria-label="אישור מחיקת הרשימה" className="flex min-w-0 flex-wrap items-center gap-2">
                <span>למחוק את „{current.name}” עם כל הפריטים?</span>
                <Button variant="danger" onClick={removeList}>
                  כן, למחוק
                </Button>
                <Button onClick={() => setConfirmDelete(false)}>ביטול</Button>
              </div>
            ) : (
              <Button variant="danger" className="self-start" onClick={() => setConfirmDelete(true)}>
                <Trash2 aria-hidden="true" className="size-5" />
                מחיקת הרשימה
              </Button>
            ))}
        </section>
      )}
    </div>
  );
}

/** "הזמנה אונליין": the chain's own search per item, and the list to copy. Nothing is sent by the app. */
function OnlineOrder({ items, options, amounts }: { items: readonly ShoppingItem[]; options: OptionLists; amounts: AmountsMode }) {
  const [chain, setChain] = useState<OrderChainId>(readOrderChain);
  const [copied, setCopied] = useState<string | null>(null);
  const chainName = ORDER_CHAINS.find((c) => c.id === chain)?.name ?? '';
  const perItem = hasSearch(chain);
  /** Copies the list; `then` is what to say once it is on the clipboard. */
  function copy(then: string) {
    const text = orderListText(items, options.unit, amounts);
    const failed = 'לא הצלחנו להעתיק. אפשר לסמן את הרשימה ולהעתיק ידנית.';
    let done: Promise<void> | undefined;
    try {
      done = navigator.clipboard?.writeText(text);
    } catch {
      done = undefined;
    }
    if (!done) {
      setCopied(failed);
      return;
    }
    done.then(
      () => setCopied(then),
      () => setCopied(failed),
    );
  }
  return (
    <details className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card" data-testid="online-order">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-xl font-bold">
        <ShoppingBag aria-hidden="true" className="size-6 shrink-0" />
        הזמנה אונליין
      </summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3">
        <p className="text-ink-muted">אתר הרשת נפתח בלשונית חדשה, והרשימה מועתקת כדי להדביק אותה שם. את ההתחברות, הסל והתשלום עושים באתר הרשת; האפליקציה לא נכנסת לחשבון שלכם.</p>
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="w-full min-w-0 max-w-xs">
            <SelectField
              label="רשת"
              value={chain}
              onChange={(e) => {
                const c = e.target.value as OrderChainId;
                setChain(c);
                writeOrderChain(c);
                setCopied(null);
              }}
              data-testid="order-chain"
            >
              {ORDER_CHAINS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
          </div>
          <a
            href={chainSite(chain)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => copy(orderInstructions(chain))}
            className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl border border-accent bg-accent px-4 py-2 font-semibold text-on-accent hover:border-accent-strong hover:bg-accent-strong"
            data-testid="order-open"
          >
            <ExternalLink aria-hidden="true" className="size-5 shrink-0" />
            <span className="min-w-0 break-words">כניסה ל{chainName} והעתקת הרשימה</span>
            <span className="sr-only"> (נפתח בלשונית חדשה)</span>
          </a>
          <Button type="button" variant="secondary" onClick={() => copy('הרשימה הועתקה.')}>
            <Copy aria-hidden="true" className="size-5" />
            העתקה בלבד
          </Button>
        </div>
        {copied && (
          <p role="status" className="min-w-0 break-words rounded-xl bg-sunken p-3" data-testid="order-status">
            {copied}
          </p>
        )}
        {!perItem && <p className="text-ink-muted">באתר {chainName} אין קישור חיפוש ישיר לכל פריט, ולכן מעתיקים את הרשימה.</p>}
        {perItem && <ul className="flex min-w-0 flex-col" aria-label={`חיפוש ב${chainName}`}>
          {items.map((it) => (
            <li key={it.id} className="flex min-h-11 min-w-0 items-center justify-between gap-3 border-b border-line py-1 last:border-b-0">
              <span className="min-w-0 break-words">{it.name}</span>
              <a
                href={chainSearchUrl(chain, it.name) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 shrink-0 items-center gap-1 font-semibold text-accent-strong underline"
                data-testid="order-link"
              >
                חיפוש ב{chainName}
                <ExternalLink aria-hidden="true" className="size-4" />
                <span className="sr-only">: {it.name} (נפתח בלשונית חדשה)</span>
              </a>
            </li>
          ))}
        </ul>}
      </div>
    </details>
  );
}

function ItemGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h3 className="text-lg font-bold break-words">{label}</h3>
      <ul className="flex min-w-0 flex-col">{children}</ul>
    </section>
  );
}

function ItemRow({ item, alsoIn = [], familyId, listId, options, amounts, canEdit, onError }: { item: ShoppingItem; alsoIn?: readonly string[]; familyId: string; listId: string; options: OptionLists; amounts: AmountsMode; canEdit: boolean; onError: (e: unknown) => void }) {
  const unit = isCountUnitKey(options.unit.find((u) => u.id === item.unitId)?.systemKey) ? null : labelOf(options.unit, item.unitId);
  const amount = item.qty !== null ? niceQty(item.qty) : '';
  // Packages are a display of the exact amount, which is kept and shown small underneath.
  const packed = amounts === 'packages' ? toPackages(item, options.unit) : null;
  const id = `item-${item.id}`;
  return (
    <li className="flex min-h-11 min-w-0 items-center gap-3 border-b border-line py-1 last:border-b-0" data-testid="shopping-item">
      <input
        id={id}
        type="checkbox"
        checked={item.checked}
        onChange={(e) => setChecked(familyId, listId, item.id, e.target.checked).catch(onError)}
        className="size-6 shrink-0 accent-[var(--color-accent)]"
      />
      <label htmlFor={id} className={`flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 break-words ${item.checked ? 'text-ink-muted line-through' : ''}`}>
        <span className="font-semibold">{item.name}</span>
        {packed ? (
          <>
            <span className="text-ink-muted" data-qty="packages">
              – <bdi>{formatPackages(packed)}</bdi>
            </span>
            <span className="w-full text-sm text-ink-muted" data-testid="shopping-exact">
              במתכונים: <bdi>{amount}</bdi> {unit}
            </span>
          </>
        ) : (
          (amount || unit) && (
            <span className="text-ink-muted" data-qty>
              <bdi>{amount}</bdi> {unit}
            </span>
          )
        )}
        {alsoIn.length > 0 && <span className="w-full text-sm text-ink-muted">גם ב: {alsoIn.join(', ')}</span>}
      </label>
      {canEdit && (
        <button type="button" onClick={() => deleteItems(familyId, listId, [item]).catch(onError)} aria-label={`הסרה: ${item.name}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:text-danger">
          <X aria-hidden="true" className="size-5" />
        </button>
      )}
    </li>
  );
}

function ManualAdd({ user, familyId, listId, options, full, onError }: { user: User; familyId: string; listId: string; options: OptionLists; full: boolean; onError: (e: unknown) => void }) {
  const [name, setName] = useState('');
  const [aisle, setAisle] = useState('auto');
  function add(ev: FormEvent) {
    ev.preventDefault();
    if (!name.trim() || full) return;
    addManualItem(user, familyId, listId, name, aisle === 'auto' ? 'auto' : aisle === 'none' ? null : aisle, options.aisle).catch(onError);
    setName('');
  }
  return (
    <form onSubmit={add} className="flex min-w-0 flex-wrap items-end gap-3" aria-label="הוספת פריט">
      <div className="min-w-0 flex-[2_1_12rem]">
        <TextField label="פריט נוסף" value={name} onChange={(e) => setName(e.target.value)} maxLength={SHOPPING_LIMITS.itemName} placeholder="למשל: נייר אפייה" />
      </div>
      <div className="min-w-0 flex-[1_1_10rem]">
        <SelectField label="מחלקה" value={aisle} onChange={(e) => setAisle(e.target.value)}>
          <option value="auto">לפי הפריט</option>
          {options.aisle
            .filter((a) => !a.archived)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          <option value="none">בלי מחלקה</option>
        </SelectField>
      </div>
      <Button type="submit" disabled={!name.trim() || full}>
        <Plus aria-hidden="true" className="size-5" />
        הוספה
      </Button>
      {full && <p className="w-full text-ink-muted">ברשימה כבר {SHOPPING_LIMITS.items} פריטים. אפשר לנקות מסומנים או לפתוח רשימה חדשה.</p>}
    </form>
  );
}

function AddFromRecipes({
  user,
  familyId,
  recipes,
  options,
  current,
  existing,
  ready,
  preselect,
  onDone,
  onError,
}: {
  user: User;
  familyId: string;
  recipes: Recipe[];
  options: OptionLists;
  current: ShoppingList | null;
  existing: readonly ShoppingItem[];
  ready: boolean;
  preselect: string | null;
  onDone: (message: string, listId: string) => void;
  onError: (e: unknown) => void;
}) {
  const live = recipes.filter((r) => !r.deletedAt && r.ingredientGroups.some((g) => g.items.length > 0)).sort((a, b) => a.title.localeCompare(b.title, 'he'));
  const [chosen, setChosen] = useState<Record<string, number | null>>(() => {
    const r = live.find((x) => x.id === preselect);
    return r ? { [r.id]: r.servings } : {};
  });
  const [filter, setFilter] = useState('');
  const picked = live.filter((r) => r.id in chosen);
  const shown = filter.trim() ? live.filter((r) => r.title.includes(filter.trim())) : live;

  function add() {
    if (!picked.length || !ready) return;
    const res = addRecipes(
      user,
      familyId,
      current ? { listId: current.id } : { newListName: DEFAULT_LIST_NAME },
      existing,
      picked.map((recipe) => ({ recipe, servings: chosen[recipe.id] ?? null })),
      options.unit,
      options.aisle,
    );
    res.done.catch(onError);
    setChosen({});
    onDone(`נוספו ${res.added} פריטים${res.merged ? `, ו-${res.merged} אוחדו עם מה שכבר ברשימה` : ''}.${res.waterSkipped ? ' מים לא נוספו לרשימה.' : ''}`, res.listId);
  }

  return (
    <details open={preselect !== null || !current} className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-xl font-bold">
        <ListPlus aria-hidden="true" className="size-6 shrink-0" />
        הוספה ממתכונים
      </summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3">
        {live.length > 8 && <TextField label="חיפוש מתכון" value={filter} onChange={(e) => setFilter(e.target.value)} />}
        <ul className="flex max-h-96 min-w-0 flex-col overflow-y-auto" aria-label="מתכונים להוספה">
          {shown.map((r) => {
            const on = r.id in chosen;
            const id = `pick-${r.id}`;
            return (
              <li key={r.id} className="flex min-h-11 min-w-0 flex-wrap items-center gap-3 border-b border-line py-1 last:border-b-0">
                <input
                  id={id}
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    setChosen((c) => (on ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== r.id)) : { ...c, [r.id]: r.servings }))
                  }
                  className="size-6 shrink-0 accent-[var(--color-accent)]"
                />
                <label htmlFor={id} className="min-w-0 flex-1 break-words">
                  {r.title}
                </label>
                {on && r.servings !== null && (
                  <label className="flex items-center gap-2 text-base">
                    מנות
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={chosen[r.id] ?? r.servings}
                      onChange={(e) => {
                        const n = Math.max(1, Math.min(1000, Math.round(Number(e.target.value)) || 1));
                        setChosen((c) => ({ ...c, [r.id]: n }));
                      }}
                      aria-label={`מנות: ${r.title}`}
                      className="min-h-11 w-20 rounded-lg border border-line bg-surface px-2 text-center"
                    />
                  </label>
                )}
              </li>
            );
          })}
        </ul>
        <Button variant="primary" className="self-start" disabled={!picked.length || !ready} onClick={add}>
          <ShoppingCart aria-hidden="true" className="size-5" />
          {picked.length > 1 ? `הוספת ${picked.length} מתכונים לרשימה` : 'הוספה לרשימה'}
        </Button>
      </div>
    </details>
  );
}
