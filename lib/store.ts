// Camada de dados: a mesma interface para o Supabase (usuário logado) e para o navegador (modo demonstração).
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_CATEGORIES, normalizeName, type Category, type CategoryPatch, type Kind, type Transaction, type TransactionInput,
} from "@/lib/finance";

export interface Store {
  load(): Promise<{ categories: Category[]; transactions: Transaction[] }>;
  saveTransaction(input: TransactionInput): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;
  createCategory(name: string, kind: Kind): Promise<Category>;
  /** Renomeia e/ou define o limite mensal. */
  updateCategory(id: string, patch: CategoryPatch): Promise<Category>;
  /** Exclui a categoria; se `moveTo` for informado, antes move os lançamentos dela para essa categoria. */
  deleteCategory(id: string, moveTo: string | null): Promise<void>;
}

/** Erro com mensagem pronta para mostrar ao usuário. */
export class StoreError extends Error {}

const DUPLICATE = "Já existe uma categoria com esse nome.";
const IN_USE = "Esta categoria tem lançamentos. Escolha para qual categoria movê-los.";
const OFFLINE = "Não foi possível concluir agora. Verifique sua conexão e tente novamente.";

// ---------------------------------------------------------------- Supabase

type TransactionRow = { id: string; description: string; category_id: string; date: string; amount: number | string; type: Kind };
type CategoryRow = { id: string; name: string; kind: Kind; monthly_limit: number | string | null };

const TX_COLUMNS = "id, description, category_id, date, amount, type";
const CAT_COLUMNS = "id, name, kind, monthly_limit";

const fromRow = (row: TransactionRow): Transaction => ({
  id: row.id, title: row.description, categoryId: row.category_id, date: row.date, amount: Number(row.amount), kind: row.type,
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
      return { categories: cats.map(fromCategoryRow), transactions };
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
  };
}

// ---------------------------------------------------------------- Navegador (modo demonstração)

const KEY = "poupabem-demo-v2";
type LocalData = { categories: Category[]; transactions: Transaction[] };

function demoData(): LocalData {
  const categories: Category[] = DEFAULT_CATEGORIES.map(c => ({ ...c, id: crypto.randomUUID(), monthlyLimit: null }));
  const id = (name: string, kind: Kind) => categories.find(c => c.name === name && c.kind === kind)!.id;
  return {
    categories,
    transactions: [
      { id: crypto.randomUUID(), title: "Salário", categoryId: id("Salário", "income"), date: "2026-12-02", amount: 4800, kind: "income" },
      { id: crypto.randomUUID(), title: "Supermercado", categoryId: id("Alimentação", "expense"), date: "2026-12-02", amount: 286.4, kind: "expense" },
      { id: crypto.randomUUID(), title: "Internet", categoryId: id("Moradia", "expense"), date: "2026-12-01", amount: 109.9, kind: "expense" },
      { id: crypto.randomUUID(), title: "Freelance", categoryId: id("Renda extra", "income"), date: "2026-11-29", amount: 650, kind: "income" },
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
    return data;
  };
  const write = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* sem armazenamento: segue só na memória */ } };
  const findDuplicate = (name: string, kind: Kind, exceptId?: string) =>
    read().categories.some(c => c.kind === kind && c.id !== exceptId && c.name.toLowerCase() === normalizeName(name).toLowerCase());

  return {
    async load() {
      const d = read();
      write();
      return { categories: [...d.categories], transactions: [...d.transactions] };
    },
    async saveTransaction(input) {
      const d = read();
      const saved: Transaction = { ...input, id: input.id ?? crypto.randomUUID() };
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
      if (moveTo) d.transactions = d.transactions.map(t => (t.categoryId === id ? { ...t, categoryId: moveTo } : t));
      else if (d.transactions.some(t => t.categoryId === id)) throw new StoreError(IN_USE);
      d.categories = d.categories.filter(c => c.id !== id);
      write();
    },
  };
}
