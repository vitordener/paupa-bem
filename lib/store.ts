// Camada de dados: a mesma interface para o Supabase (usuário logado) e para o navegador (modo demonstração).
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_CATEGORIES, dueOccurrences, normalizeName, todayLocal,
  type Category, type CategoryPatch, type Kind, type RecurringInput, type RecurringPatch, type RecurringRule,
  type Transaction, type TransactionInput,
} from "@/lib/finance";

export interface Store {
  /** Gera os recorrentes vencidos e carrega tudo. */
  load(): Promise<{ categories: Category[]; transactions: Transaction[]; recurring: RecurringRule[] }>;
  saveTransaction(input: TransactionInput): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;
  createCategory(name: string, kind: Kind): Promise<Category>;
  /** Renomeia e/ou define o limite mensal. */
  updateCategory(id: string, patch: CategoryPatch): Promise<Category>;
  /** Exclui a categoria; se `moveTo` for informado, antes move os lançamentos dela para essa categoria. */
  deleteCategory(id: string, moveTo: string | null): Promise<void>;
  /** Cria a regra; os lançamentos vencidos são gerados no próximo load(). */
  createRecurring(input: RecurringInput): Promise<void>;
  updateRecurring(id: string, patch: RecurringPatch): Promise<void>;
  /** Exclui a regra. Os lançamentos já gerados continuam. */
  deleteRecurring(id: string): Promise<void>;
}

/** Erro com mensagem pronta para mostrar ao usuário. */
export class StoreError extends Error {}

const DUPLICATE = "Já existe uma categoria com esse nome.";
const IN_USE = "Esta categoria tem lançamentos. Escolha para qual categoria movê-los.";
const OFFLINE = "Não foi possível concluir agora. Verifique sua conexão e tente novamente.";

// ---------------------------------------------------------------- Supabase

type TransactionRow = { id: string; description: string; category_id: string; date: string; amount: number | string; type: Kind; recurring_id: string | null };
type RecurringRow = {
  id: string; description: string; category_id: string; amount: number | string; type: Kind;
  day_of_month: number; start_month: string; last_generated_month: string | null;
};
type CategoryRow = { id: string; name: string; kind: Kind; monthly_limit: number | string | null };

const TX_COLUMNS = "id, description, category_id, date, amount, type, recurring_id";
const RULE_COLUMNS = "id, description, category_id, amount, type, day_of_month, start_month, last_generated_month";
const CAT_COLUMNS = "id, name, kind, monthly_limit";

const fromRow = (row: TransactionRow): Transaction => ({
  id: row.id, title: row.description, categoryId: row.category_id, date: row.date, amount: Number(row.amount), kind: row.type,
  recurringId: row.recurring_id,
});

const fromRuleRow = (row: RecurringRow): RecurringRule => ({
  id: row.id, title: row.description, categoryId: row.category_id, amount: Number(row.amount), kind: row.type,
  day: row.day_of_month, startMonth: row.start_month.slice(0, 7), lastGenerated: row.last_generated_month?.slice(0, 7) ?? null,
});

const fromCategoryRow = (row: CategoryRow): Category => ({
  id: row.id, name: row.name, kind: row.kind, monthlyLimit: row.monthly_limit === null ? null : Number(row.monthly_limit),
});

function fail(error: { code?: string; message?: string } | null): never {
  if (error?.code === "23505") throw new StoreError(DUPLICATE);
  if (error?.code === "23503") throw new StoreError(IN_USE);
  throw new StoreError(OFFLINE);
}

export function supabaseStore(supabase: SupabaseClient): Store {
  return {
    async load() {
      // Gera os lançamentos recorrentes que já venceram (data local do usuário).
      const { error: genError } = await supabase.rpc("generate_recurring_transactions", { p_today: todayLocal() });
      if (genError) fail(genError);

      const { data: rules, error: ruleError } = await supabase.from("recurring_transactions").select(RULE_COLUMNS).returns<RecurringRow[]>();
      if (ruleError || !rules) fail(ruleError);

      const { data: cats, error: catError } = await supabase.from("categories").select(CAT_COLUMNS).returns<CategoryRow[]>();
      if (catError || !cats) fail(catError);

      // Busca todos os lançamentos, em páginas de 1000 (limite por requisição do Supabase).
      const PAGE = 1000;
      const transactions: Transaction[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from("transactions")
          .select(TX_COLUMNS)
          .order("date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, from + PAGE - 1)
          .returns<TransactionRow[]>();
        if (error || !data) fail(error);
        transactions.push(...data.map(fromRow));
        if (data.length < PAGE) break;
      }
      return { categories: cats.map(fromCategoryRow), transactions, recurring: rules.map(fromRuleRow) };
    },

    async saveTransaction(input) {
      const payload = { description: input.title, category_id: input.categoryId, date: input.date, amount: input.amount, type: input.kind };
      const query = input.id
        ? supabase.from("transactions").update(payload).eq("id", input.id)
        : supabase.from("transactions").insert(payload);
      const { data, error } = await query.select(TX_COLUMNS).single<TransactionRow>();
      if (error || !data) fail(error);
      return fromRow(data);
    },

    async deleteTransaction(id) {
      const { error } = await supabase.from("transactions").delete().eq("id", id);
      if (error) fail(error);
    },

    async createCategory(name, kind) {
      const { data, error } = await supabase.from("categories").insert({ name: normalizeName(name), kind })
        .select(CAT_COLUMNS).single<CategoryRow>();
      if (error || !data) fail(error);
      return fromCategoryRow(data);
    },

    async updateCategory(id, patch) {
      const changes: Record<string, unknown> = {};
      if (patch.name !== undefined) changes.name = normalizeName(patch.name);
      if (patch.monthlyLimit !== undefined) changes.monthly_limit = patch.monthlyLimit;
      const { data, error } = await supabase.from("categories").update(changes).eq("id", id)
        .select(CAT_COLUMNS).single<CategoryRow>();
      if (error || !data) fail(error);
      return fromCategoryRow(data);
    },

    async deleteCategory(id, moveTo) {
      const { error } = await supabase.rpc("delete_category", { p_id: id, p_move_to: moveTo });
      if (error) fail(error);
    },

    async createRecurring(input) {
      const { error } = await supabase.from("recurring_transactions").insert({
        description: input.title.trim(), category_id: input.categoryId, amount: input.amount, type: input.kind,
        day_of_month: input.day, start_month: `${input.startMonth}-01`,
      });
      if (error) fail(error);
    },

    async updateRecurring(id, patch) {
      const changes: Record<string, unknown> = {};
      if (patch.title !== undefined) changes.description = patch.title.trim();
      if (patch.categoryId !== undefined) changes.category_id = patch.categoryId;
      if (patch.amount !== undefined) changes.amount = patch.amount;
      if (patch.day !== undefined) changes.day_of_month = patch.day;
      const { error } = await supabase.from("recurring_transactions").update(changes).eq("id", id);
      if (error) fail(error);
    },

    async deleteRecurring(id) {
      const { error } = await supabase.from("recurring_transactions").delete().eq("id", id);
      if (error) fail(error);
    },
  };
}

// ---------------------------------------------------------------- Navegador (modo demonstração)

const KEY = "poupabem-demo-v2";
type LocalData = { categories: Category[]; transactions: Transaction[]; recurring: RecurringRule[] };

function demoData(): LocalData {
  const categories: Category[] = DEFAULT_CATEGORIES.map(c => ({ ...c, id: crypto.randomUUID(), monthlyLimit: null }));
  const id = (name: string, kind: Kind) => categories.find(c => c.name === name && c.kind === kind)!.id;
  return {
    categories,
    recurring: [],
    transactions: [
      { id: crypto.randomUUID(), title: "Salário", categoryId: id("Salário", "income"), date: "2026-12-02", amount: 4800, kind: "income", recurringId: null },
      { id: crypto.randomUUID(), title: "Supermercado", categoryId: id("Alimentação", "expense"), date: "2026-12-02", amount: 286.4, kind: "expense", recurringId: null },
      { id: crypto.randomUUID(), title: "Internet", categoryId: id("Moradia", "expense"), date: "2026-12-01", amount: 109.9, kind: "expense", recurringId: null },
      { id: crypto.randomUUID(), title: "Freelance", categoryId: id("Renda extra", "income"), date: "2026-11-29", amount: 650, kind: "income", recurringId: null },
    ],
  };
}

export function localStore(): Store {
  let data: LocalData | null = null;
  const read = (): LocalData => {
    if (data) return data;
    try { data = JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { data = null; }
    if (!data) data = demoData();
    data.categories = data.categories.map(c => ({ ...c, monthlyLimit: c.monthlyLimit ?? null }));
    data.recurring ??= [];
    data.transactions = data.transactions.map(t => ({ ...t, recurringId: t.recurringId ?? null }));
    return data;
  };
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* sem armazenamento: segue só na memória */ } };
  const findDuplicate = (name: string, kind: Kind, exceptId?: string) =>
    read().categories.some(c => c.kind === kind && c.id !== exceptId && c.name.toLowerCase() === normalizeName(name).toLowerCase());

  return {
    async load() {
      const d = read();
      // Gera os recorrentes vencidos (mesma regra da função do banco).
      const today = todayLocal();
      for (const rule of d.recurring) {
        for (const occ of dueOccurrences(rule, today)) {
          if (!d.transactions.some(t => t.recurringId === rule.id && t.date === occ.date)) {
            d.transactions.push({
              id: crypto.randomUUID(), title: rule.title, categoryId: rule.categoryId, date: occ.date,
              amount: rule.amount, kind: rule.kind, recurringId: rule.id,
            });
          }
          rule.lastGenerated = occ.month;
        }
      }
      write();
      return { categories: [...d.categories], transactions: [...d.transactions], recurring: d.recurring.map(r => ({ ...r })) };
    },
    async saveTransaction(input) {
      const d = read();
      const previous = d.transactions.find(t => t.id === input.id);
      const saved: Transaction = { ...input, id: input.id ?? crypto.randomUUID(), recurringId: previous?.recurringId ?? null };
      d.transactions = [saved, ...d.transactions.filter(t => t.id !== saved.id)];
      write();
      return saved;
    },
    async deleteTransaction(id) {
      const d = read();
      d.transactions = d.transactions.filter(t => t.id !== id);
      write();
    },
    async createCategory(name, kind) {
      if (findDuplicate(name, kind)) throw new StoreError(DUPLICATE);
      const created: Category = { id: crypto.randomUUID(), name: normalizeName(name), kind, monthlyLimit: null };
      read().categories.push(created);
      write();
      return created;
    },
    async updateCategory(id, patch) {
      const d = read();
      const cat = d.categories.find(c => c.id === id);
      if (!cat) throw new StoreError(OFFLINE);
      if (patch.name !== undefined) {
        if (findDuplicate(patch.name, cat.kind, id)) throw new StoreError(DUPLICATE);
        cat.name = normalizeName(patch.name);
      }
      if (patch.monthlyLimit !== undefined) cat.monthlyLimit = cat.kind === "expense" ? patch.monthlyLimit : null;
      write();
      return { ...cat };
    },
    async deleteCategory(id, moveTo) {
      const d = read();
      if (moveTo) {
        d.transactions = d.transactions.map(t => (t.categoryId === id ? { ...t, categoryId: moveTo } : t));
        d.recurring = d.recurring.map(r => (r.categoryId === id ? { ...r, categoryId: moveTo } : r));
      } else if (d.transactions.some(t => t.categoryId === id) || d.recurring.some(r => r.categoryId === id)) {
        throw new StoreError(IN_USE);
      }
      d.categories = d.categories.filter(c => c.id !== id);
      write();
    },
    async createRecurring(input) {
      read().recurring.push({ ...input, title: input.title.trim(), id: crypto.randomUUID(), lastGenerated: null });
      write();
    },
    async updateRecurring(id, patch) {
      const rule = read().recurring.find(r => r.id === id);
      if (!rule) throw new StoreError(OFFLINE);
      Object.assign(rule, patch, patch.title !== undefined ? { title: patch.title.trim() } : {});
      write();
    },
    async deleteRecurring(id) {
      const d = read();
      d.recurring = d.recurring.filter(r => r.id !== id);
      d.transactions = d.transactions.map(t => (t.recurringId === id ? { ...t, recurringId: null } : t));
      write();
    },
  };
}
