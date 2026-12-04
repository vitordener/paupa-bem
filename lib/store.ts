// Camada de dados: a mesma interface para o Supabase (usuário logado) e para o navegador (modo demonstração).
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_CATEGORIES, dueOccurrences, splitInstallments, normalizeName, todayLocal,
  type Account, type AccountInput, type Category, type CategoryPatch, type Goal, type GoalEntry, type GoalInput, type Kind, type RecurringInput, type RecurringPatch, type RecurringRule,
  type SplitInput, type Transaction, type TransactionInput, type Transfer, type TransferInput,
} from "@/lib/finance";
import { normalizePattern, type ImportRule } from "@/lib/statement";
import { recordLimit, type LimitChange } from "@/lib/week";

export interface Store {
  /** Gera os recorrentes vencidos e carrega tudo. */
  load(): Promise<LoadedData>;
  saveTransaction(input: TransactionInput): Promise<Transaction>;
  /** Cria uma compra parcelada (todas as parcelas de uma vez). */
  createInstallments(input: TransactionInput, count: number): Promise<Transaction[]>;
  /** Exclui todas as parcelas de uma compra. */
  /** Grava uma compra dividida em categorias, trocando de uma vez os lançamentos em `replaceIds`. Uma parte só desfaz a divisão. */
  saveSplit(input: SplitInput): Promise<Transaction[]>;
  /** Exclui todas as partes de uma compra dividida. */
  /** Exclui (vai para a lixeira, 30 dias) e devolve o lote, para desfazer ou recuperar junto. */
  trashTransactions(ids: string[]): Promise<TrashBatch>;
  /** Tira o lote da lixeira e devolve os lançamentos. */
  restoreTrash(batch: string): Promise<Transaction[]>;
  /** Apaga de vez um lote da lixeira (ou tudo, com null). */
  purgeTrash(batch: string | null): Promise<void>;
  /** Desfaz uma exclusão: grava de volta os mesmos lançamentos (mesmo id, parcelas, divisão e comprovante). */
  /** Muda a categoria de vários lançamentos de uma vez. */
  recategorize(ids: string[], categoryId: string): Promise<void>;
  /** Troca a conta (ou tira, com null) de vários lançamentos. */
  reassignAccount(ids: string[], accountId: string | null): Promise<void>;
  /** Importa vários lançamentos de uma vez (todos ou nenhum). */
  importTransactions(inputs: TransactionInput[]): Promise<Transaction[]>;
  /** Guarda a foto de um comprovante e devolve o caminho para salvar no lançamento. */
  uploadReceipt(image: Blob): Promise<string>;
  /** Endereço temporário para mostrar a foto. */
  receiptUrl(path: string): Promise<string>;
  /** Apaga a foto (sem erro se já não existir). */
  removeReceipt(path: string): Promise<void>;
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
  createGoal(input: GoalInput): Promise<Goal>;
  updateGoal(id: string, input: GoalInput): Promise<Goal>;
  /** Exclui a meta e os movimentos dela. */
  deleteGoal(id: string): Promise<void>;
  /** Guarda (valor positivo) ou retira (negativo) dinheiro de uma meta. */
  addGoalEntry(goalId: string, amount: number, date: string): Promise<GoalEntry>;
  deleteGoalEntry(id: string): Promise<void>;
  createAccount(input: AccountInput): Promise<Account>;
  updateAccount(id: string, input: AccountInput): Promise<Account>;
  /** Exclui a conta; os lançamentos dela ficam "sem conta". */
  deleteAccount(id: string): Promise<void>;
  saveTransfer(input: TransferInput): Promise<Transfer>;
  deleteTransfer(id: string): Promise<void>;
  /** Cria uma regra de importação (troca a que já existir com o mesmo texto e tipo). */
  saveImportRule(input: Omit<ImportRule, "id">): Promise<ImportRule>;
  deleteImportRule(id: string): Promise<void>;
  /** Guarda uma busca como atalho (se já existir, devolve a mesma). */
  saveSearch(query: string): Promise<SavedSearch>;
  deleteSearch(id: string): Promise<void>;
  /** Nome curto do atalho; vazio volta a mostrar a própria busca. */
  renameSearch(id: string, name: string): Promise<SavedSearch>;
  /** Grava a ordem dos atalhos (todos os ids, na ordem desejada). */
  reorderSearches(ids: string[]): Promise<void>;
  /** Atalho com que a lista abre (null: nenhum). */
  setDefaultSearch(id: string | null): Promise<void>;
  /** Teto de gasto por semana (segunda a domingo); null tira o teto. */
  saveWeeklyLimit(amount: number | null): Promise<number | null>;
}

/** Maior teto semanal aceito (o banco aceita até 999.999.999,99). */
export const MAX_WEEKLY_LIMIT = 999_999_999.99;
const BAD_WEEKLY_LIMIT = "Informe um valor maior que zero.";
function checkWeeklyLimit(amount: number | null) {
  if (amount === null) return null;
  if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_WEEKLY_LIMIT) throw new StoreError(BAD_WEEKLY_LIMIT);
  return Math.round(amount * 100) / 100;
}

/** Busca salva como atalho acima da lista. */
export type SavedSearch = { id: string; query: string; name: string | null; isDefault: boolean };
export const MAX_SEARCH_NAME = 30;
const cleanSearchName = (n: string) => n.trim().replace(/\s+/g, " ").slice(0, MAX_SEARCH_NAME).trim() || null;
export const MAX_SAVED_SEARCHES = 12;
const SEARCHES_CHANGED = "Seus atalhos mudaram. Recarregue a página.";
/** Texto da busca como é guardado: sem espaços nas pontas nem repetidos, até 80 letras. */
export const cleanSearch = (q: string) => q.trim().replace(/\s+/g, " ").slice(0, 80).trim();

/** Lançamentos excluídos juntos (um, todas as parcelas ou a compra dividida inteira). */
export type TrashBatch = { batch: string; deletedAt: string; items: Transaction[] };
export const TRASH_DAYS = 30;
const DAY_MS = 86_400_000;
/** Ainda está dentro dos 30 dias? */
export const inTrashWindow = (b: TrashBatch, now = Date.now()) => now - new Date(b.deletedAt).getTime() < TRASH_DAYS * DAY_MS;

export type LoadedData = {
  categories: Category[]; transactions: Transaction[]; recurring: RecurringRule[]; goals: Goal[]; goalEntries: GoalEntry[];
  accounts: Account[];
  transfers: Transfer[];
  importRules: ImportRule[];
  savedSearches: SavedSearch[];
  trash: TrashBatch[];
  weeklyLimit: number | null;
  /** Quando o teto mudou (para comparar cada semana com o teto que valia nela). */
  weeklyLimitHistory: LimitChange[];
};

/** Erro com mensagem pronta para mostrar ao usuário. */
export class StoreError extends Error {}

const DUPLICATE = "Já existe uma categoria com esse nome.";
const IN_USE = "Esta categoria tem lançamentos. Escolha para qual categoria movê-los.";
const OFFLINE = "Não foi possível concluir agora. Verifique sua conexão e tente novamente.";
const RESTORE_FAILED = "Não deu para recuperar: a categoria desse lançamento foi excluída. Crie a categoria de novo e tente outra vez.";
const TRASH_STALE = "Esse lançamento mudou ou já foi excluído. Recarregue a página.";
const TRASH_GONE = "Isso não está mais na lixeira.";
const TOO_MANY_SEARCHES = "Você já tem 12 buscas salvas. Apague uma para salvar outra.";
const RECEIPTS = "receipts";
const RECEIPT_FAILED = "Não foi possível enviar a foto. Verifique a conexão e tente de novo.";
const RECEIPT_MISSING = "Não foi possível abrir a foto do comprovante.";
const DEMO_RECEIPTS = "poupabem-demo-receipts";
const DUPLICATE_ACCOUNT = "Já existe uma conta com esse nome.";
const BAD_RULE = "Escreva pelo menos 2 letras do texto que aparece no extrato.";
const OVERDRAWN = "Não dá para retirar mais do que está guardado na meta.";
const SPLIT_STALE = "Esse lançamento mudou ou foi excluído. Feche e abra de novo.";

// ---------------------------------------------------------------- Supabase

type TransactionRow = {
  id: string; description: string; category_id: string; date: string; amount: number | string; type: Kind;
  recurring_id: string | null; account_id: string | null;
  installment_group: string | null; installment_number: number | null; installment_total: number | null;
  receipt_path: string | null; split_group?: string | null;
};
type TransferRow = {
  id: string; from_account_id: string | null; to_account_id: string | null; amount: number | string; date: string; note: string | null;
};
type AccountRow = {
  id: string; name: string; opening_balance: number | string; kind: "account" | "card"; closing_day: number | null; due_day: number | null;
};
type RecurringRow = {
  id: string; description: string; category_id: string; amount: number | string; type: Kind;
  day_of_month: number; start_month: string; last_generated_month: string | null; account_id: string | null;
};
type GoalRow = { id: string; name: string; target_amount: number | string; deadline_month: string | null };
type GoalEntryRow = { id: string; goal_id: string; amount: number | string; date: string };
type ImportRuleRow = { id: string; pattern: string; kind: Kind; category_id: string | null };
const IMPORT_RULE_COLUMNS = "id, pattern, kind, category_id";
const fromImportRuleRow = (row: ImportRuleRow): ImportRule => ({ id: row.id, pattern: row.pattern, kind: row.kind, categoryId: row.category_id });
type CategoryRow = { id: string; name: string; kind: Kind; monthly_limit: number | string | null; weekly_limit: number | string | null };

const TX_COLUMNS = "id, description, category_id, date, amount, type, recurring_id, account_id, installment_group, installment_number, installment_total, receipt_path, split_group";
const RULE_COLUMNS = "id, description, category_id, amount, type, day_of_month, start_month, last_generated_month, account_id";
const ACCOUNT_COLUMNS = "id, name, opening_balance, kind, closing_day, due_day";
const TRANSFER_COLUMNS = "id, from_account_id, to_account_id, amount, date, note";
const fromTransferRow = (row: TransferRow): Transfer => ({
  id: row.id, fromId: row.from_account_id, toId: row.to_account_id, amount: Number(row.amount), date: row.date, note: row.note,
});
const cleanNote = (note: string | null) => (note?.trim() ? note.trim().slice(0, 120) : null);
const fromAccountRow = (row: AccountRow): Account => ({
  id: row.id, name: row.name, opening: Number(row.opening_balance), kind: row.kind, closingDay: row.closing_day, dueDay: row.due_day,
});
const accountPayload = (input: AccountInput) => ({
  name: normalizeName(input.name), opening_balance: input.opening, kind: input.kind,
  closing_day: input.kind === "card" ? input.closingDay : null, due_day: input.kind === "card" ? input.dueDay : null,
});
const CAT_COLUMNS = "id, name, kind, monthly_limit, weekly_limit";
const GOAL_COLUMNS = "id, name, target_amount, deadline_month";
const ENTRY_COLUMNS = "id, goal_id, amount, date";

const fromGoalRow = (row: GoalRow): Goal => ({
  id: row.id, name: row.name, target: Number(row.target_amount), deadline: row.deadline_month?.slice(0, 7) ?? null,
});
const fromEntryRow = (row: GoalEntryRow): GoalEntry => ({ id: row.id, goalId: row.goal_id, amount: Number(row.amount), date: row.date });
const goalPayload = (input: GoalInput) => ({
  name: normalizeName(input.name), target_amount: input.target, deadline_month: input.deadline ? `${input.deadline}-01` : null,
});

const fromRow = (row: TransactionRow): Transaction => ({
  id: row.id, title: row.description, categoryId: row.category_id, date: row.date, amount: Number(row.amount), kind: row.type,
  recurringId: row.recurring_id, accountId: row.account_id,
  installment: row.installment_group
    ? { group: row.installment_group, number: row.installment_number ?? 1, total: row.installment_total ?? 1 } : null,
  receipt: row.receipt_path,
  split: row.split_group ?? null,
});

const fromRuleRow = (row: RecurringRow): RecurringRule => ({
  id: row.id, title: row.description, categoryId: row.category_id, amount: Number(row.amount), kind: row.type,
  day: row.day_of_month, startMonth: row.start_month.slice(0, 7), lastGenerated: row.last_generated_month?.slice(0, 7) ?? null,
  accountId: row.account_id,
});

const fromCategoryRow = (row: CategoryRow): Category => ({
  id: row.id, name: row.name, kind: row.kind, monthlyLimit: row.monthly_limit === null ? null : Number(row.monthly_limit),
  weeklyLimit: row.weekly_limit === null || row.weekly_limit === undefined ? null : Number(row.weekly_limit),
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
      const { data: goals, error: goalError } = await supabase.from("goals").select(GOAL_COLUMNS).order("created_at").returns<GoalRow[]>();
      if (goalError || !goals) fail(goalError);
      const { data: entries, error: entryError } = await supabase.from("goal_entries").select(ENTRY_COLUMNS)
        .order("date", { ascending: false }).order("created_at", { ascending: false }).returns<GoalEntryRow[]>();
      if (entryError || !entries) fail(entryError);

      const { data: accounts, error: accountError } = await supabase.from("accounts").select(ACCOUNT_COLUMNS).order("created_at").returns<AccountRow[]>();
      if (accountError || !accounts) fail(accountError);

      const { data: transfers, error: transferError } = await supabase.from("transfers").select(TRANSFER_COLUMNS)
        .order("date", { ascending: false }).order("created_at", { ascending: false }).returns<TransferRow[]>();
      if (transferError || !transfers) fail(transferError);

      const { data: importRules, error: importRuleError } = await supabase.from("import_rules").select(IMPORT_RULE_COLUMNS)
        .order("created_at").returns<ImportRuleRow[]>();
      if (importRuleError || !importRules) fail(importRuleError);

      const { data: searches, error: searchError } = await supabase.from("saved_searches").select("id, query, name, isDefault:is_default")
        .order("position", { ascending: true, nullsFirst: false }).order("created_at").order("id").returns<SavedSearch[]>();
      if (searchError || !searches) fail(searchError);

      const { data: trashRows, error: trashError } = await supabase.from("deleted_transactions").select("batch, deleted_at, data")
        .order("deleted_at", { ascending: false }).returns<{ batch: string; deleted_at: string; data: TransactionRow }[]>();
      if (trashError || !trashRows) fail(trashError);
      const trash = new Map<string, TrashBatch>();
      for (const r of trashRows) {
        const b = trash.get(r.batch) ?? { batch: r.batch, deletedAt: r.deleted_at, items: [] };
        b.items.push(fromRow(r.data));
        trash.set(r.batch, b);
      }

      const { data: limitRow, error: limitError } = await supabase.from("weekly_limits").select("amount")
        .maybeSingle<{ amount: number | string }>();
      if (limitError) fail(limitError);
      const { data: limitHistory, error: limitHistoryError } = await supabase.from("weekly_limit_history").select("week, amount")
        .order("week").returns<{ week: string; amount: number | string | null }[]>();
      if (limitHistoryError || !limitHistory) fail(limitHistoryError);

      return {
        weeklyLimit: limitRow ? Number(limitRow.amount) : null,
        weeklyLimitHistory: limitHistory.map(h => ({ week: h.week, amount: h.amount === null ? null : Number(h.amount) })),
        categories: cats.map(fromCategoryRow), transactions, recurring: rules.map(fromRuleRow),
        goals: goals.map(fromGoalRow), goalEntries: entries.map(fromEntryRow), accounts: accounts.map(fromAccountRow),
        transfers: transfers.map(fromTransferRow), importRules: importRules.map(fromImportRuleRow),
        savedSearches: searches,
        trash: [...trash.values()].filter(b => inTrashWindow(b)),
      };
    },

    async saveTransaction(input) {
      const payload = {
        description: input.title, category_id: input.categoryId, date: input.date, amount: input.amount, type: input.kind,
        account_id: input.accountId, receipt_path: input.receipt,
      };
      const query = input.id
        ? supabase.from("transactions").update(payload).eq("id", input.id)
        : supabase.from("transactions").insert(payload);
      const { data, error } = await query.select(TX_COLUMNS).single<TransactionRow>();
      if (error || !data) fail(error);
      return fromRow(data);
    },


    async trashTransactions(ids) {
      const { data, error } = await supabase.rpc("trash_transactions", { p_ids: ids });
      if (error?.code === "P0002") throw new StoreError(TRASH_STALE);
      if (error || typeof data !== "string") fail(error);
      return { batch: data, deletedAt: new Date().toISOString(), items: [] };
    },

    async restoreTrash(batch) {
      const { data, error } = await supabase.rpc("restore_transactions", { p_batch: batch });
      if (error?.code === "P0002") throw new StoreError(TRASH_GONE);
      if (error?.code === "23503") throw new StoreError(RESTORE_FAILED);
      if (error || !Array.isArray(data)) fail(error);
      return (data as TransactionRow[]).map(fromRow);
    },

    async purgeTrash(batch) {
      const query = supabase.from("deleted_transactions").delete();
      const { error } = batch ? await query.eq("batch", batch) : await query.not("batch", "is", null);
      if (error) fail(error);
    },

    async recategorize(ids, categoryId) {
      // Em lotes, para o endereço da requisição não ficar grande demais.
      for (let i = 0; i < ids.length; i += 150) {
        const { error } = await supabase.from("transactions").update({ category_id: categoryId }).in("id", ids.slice(i, i + 150));
        if (error) fail(error);
      }
    },
    async reassignAccount(ids, accountId) {
      for (let i = 0; i < ids.length; i += 150) {
        const { error } = await supabase.from("transactions").update({ account_id: accountId }).in("id", ids.slice(i, i + 150));
        if (error) fail(error);
      }
    },
    async importTransactions(inputs) {
      const rows = inputs.map(t => ({
        description: t.title, category_id: t.categoryId, date: t.date, amount: t.amount, type: t.kind, account_id: t.accountId, receipt_path: null,
      }));
      const { data, error } = await supabase.from("transactions").insert(rows).select(TX_COLUMNS).returns<TransactionRow[]>();
      if (error || !data) fail(error);
      return data.map(fromRow);
    },

    async uploadReceipt(image) {
      const { data: auth } = await supabase.auth.getSession();
      const uid = auth.session?.user.id;
      if (!uid) throw new StoreError(OFFLINE);
      const path = `${uid}/${crypto.randomUUID()}.jpg`;
      const { error } = await supabase.storage.from(RECEIPTS).upload(path, image, { contentType: "image/jpeg" });
      if (error) throw new StoreError(RECEIPT_FAILED);
      return path;
    },

    async receiptUrl(path) {
      const { data, error } = await supabase.storage.from(RECEIPTS).createSignedUrl(path, 3600);
      if (error || !data) throw new StoreError(RECEIPT_MISSING);
      return data.signedUrl;
    },

    async removeReceipt(path) {
      await supabase.storage.from(RECEIPTS).remove([path]);
    },

    async createInstallments(input, count) {
      const group = crypto.randomUUID();
      // Um único insert com todas as parcelas: ou entram todas, ou nenhuma.
      const rows = splitInstallments(input, count).map(p => ({
        description: p.title, category_id: p.categoryId, date: p.date, amount: p.amount, type: p.kind, account_id: p.accountId, receipt_path: p.receipt,
        installment_group: group, installment_number: p.number, installment_total: count,
      }));
      const { data, error } = await supabase.from("transactions").insert(rows).select(TX_COLUMNS).returns<TransactionRow[]>();
      if (error || !data) fail(error);
      return data.map(fromRow);
    },


    async saveSplit(input) {
      const { data, error } = await supabase.rpc("save_split_transaction", {
        p_replace: input.replaceIds, p_description: input.title, p_date: input.date, p_type: input.kind,
        p_account: input.accountId, p_receipt: input.receipt,
        p_parts: input.parts.map(p => ({ category_id: p.categoryId, amount: p.amount })),
      });
      if (error?.code === "P0002") throw new StoreError(SPLIT_STALE);
      if (error || !Array.isArray(data)) fail(error);
      return (data as TransactionRow[]).map(fromRow);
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
      if (patch.weeklyLimit !== undefined) changes.weekly_limit = patch.weeklyLimit;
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
        day_of_month: input.day, start_month: `${input.startMonth}-01`, account_id: input.accountId,
      });
      if (error) fail(error);
    },

    async updateRecurring(id, patch) {
      const changes: Record<string, unknown> = {};
      if (patch.title !== undefined) changes.description = patch.title.trim();
      if (patch.categoryId !== undefined) changes.category_id = patch.categoryId;
      if (patch.amount !== undefined) changes.amount = patch.amount;
      if (patch.day !== undefined) changes.day_of_month = patch.day;
      if (patch.accountId !== undefined) changes.account_id = patch.accountId;
      const { error } = await supabase.from("recurring_transactions").update(changes).eq("id", id);
      if (error) fail(error);
    },

    async deleteRecurring(id) {
      const { error } = await supabase.from("recurring_transactions").delete().eq("id", id);
      if (error) fail(error);
    },

    async createGoal(input) {
      const { data, error } = await supabase.from("goals").insert(goalPayload(input)).select(GOAL_COLUMNS).single<GoalRow>();
      if (error || !data) fail(error);
      return fromGoalRow(data);
    },

    async updateGoal(id, input) {
      const { data, error } = await supabase.from("goals").update(goalPayload(input)).eq("id", id).select(GOAL_COLUMNS).single<GoalRow>();
      if (error || !data) fail(error);
      return fromGoalRow(data);
    },

    async deleteGoal(id) {
      const { error } = await supabase.from("goals").delete().eq("id", id);
      if (error) fail(error);
    },

    async addGoalEntry(goalId, amount, date) {
      const { data, error } = await supabase.from("goal_entries").insert({ goal_id: goalId, amount, date })
        .select(ENTRY_COLUMNS).single<GoalEntryRow>();
      if (error?.code === "23514") throw new StoreError(OVERDRAWN);
      if (error || !data) fail(error);
      return fromEntryRow(data);
    },

    async deleteGoalEntry(id) {
      const { error } = await supabase.from("goal_entries").delete().eq("id", id);
      if (error?.code === "23514") throw new StoreError("Não dá para excluir: o total guardado ficaria negativo por causa das retiradas.");
      if (error) fail(error);
    },

    async createAccount(input) {
      const { data, error } = await supabase.from("accounts").insert(accountPayload(input))
        .select(ACCOUNT_COLUMNS).single<AccountRow>();
      if (error?.code === "23505") throw new StoreError(DUPLICATE_ACCOUNT);
      if (error || !data) fail(error);
      return fromAccountRow(data);
    },

    async updateAccount(id, input) {
      const { kind: _kind, ...changes } = accountPayload(input); // o tipo não muda depois de criado
      void _kind;
      const { data, error } = await supabase.from("accounts").update(changes)
        .eq("id", id).select(ACCOUNT_COLUMNS).single<AccountRow>();
      if (error?.code === "23505") throw new StoreError(DUPLICATE_ACCOUNT);
      if (error || !data) fail(error);
      return fromAccountRow(data);
    },

    async deleteAccount(id) {
      const { error } = await supabase.from("accounts").delete().eq("id", id);
      if (error) fail(error);
    },

    async saveTransfer(input) {
      const payload = {
        from_account_id: input.fromId, to_account_id: input.toId, amount: input.amount, date: input.date, note: cleanNote(input.note),
      };
      const query = input.id
        ? supabase.from("transfers").update(payload).eq("id", input.id)
        : supabase.from("transfers").insert(payload);
      const { data, error } = await query.select(TRANSFER_COLUMNS).single<TransferRow>();
      if (error || !data) fail(error);
      return fromTransferRow(data);
    },

    async deleteTransfer(id) {
      const { error } = await supabase.from("transfers").delete().eq("id", id);
      if (error) fail(error);
    },
    async saveSearch(raw) {
      const query = cleanSearch(raw);
      const { data, error } = await supabase.from("saved_searches").insert({ query }).select("id, query, name, isDefault:is_default").single<SavedSearch>();
      if (error?.code === "23505") {
        const { data: same, error: again } = await supabase.from("saved_searches").select("id, query, name, isDefault:is_default").eq("query", query).single<SavedSearch>();
        if (again || !same) fail(again);
        return same;
      }
      if (error?.code === "23514") throw new StoreError(TOO_MANY_SEARCHES);
      if (error || !data) fail(error);
      return data;
    },

    async deleteSearch(id) {
      const { error } = await supabase.from("saved_searches").delete().eq("id", id);
      if (error) fail(error);
    },

    async renameSearch(id, raw) {
      const { data, error } = await supabase.from("saved_searches").update({ name: cleanSearchName(raw) }).eq("id", id)
        .select("id, query, name, isDefault:is_default").single<SavedSearch>();
      if (error?.code === "PGRST116") throw new StoreError("Essa busca salva não existe mais. Recarregue a página.");
      if (error || !data) fail(error);
      return data;
    },

    async setDefaultSearch(id) {
      const { error } = await supabase.rpc("set_default_search", { p_id: id });
      if (error?.code === "P0002") throw new StoreError("Essa busca salva não existe mais. Recarregue a página.");
      if (error) fail(error);
    },

    async reorderSearches(ids) {
      const { error } = await supabase.rpc("reorder_saved_searches", { p_ids: ids });
      if (error?.code === "P0002") throw new StoreError(SEARCHES_CHANGED);
      if (error) fail(error);
    },

    async saveWeeklyLimit(raw) {
      const amount = checkWeeklyLimit(raw);
      if (amount === null) {
        const { error } = await supabase.from("weekly_limits").delete().not("user_id", "is", null);
        if (error) fail(error);
        return null;
      }
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new StoreError("Entre na sua conta para salvar.");
      const { data, error } = await supabase.from("weekly_limits")
        .upsert({ user_id: auth.user.id, amount, updated_at: new Date().toISOString() })
        .select("amount").single<{ amount: number | string }>();
      if (error || !data) fail(error);
      return Number(data.amount);
    },

    async saveImportRule(input) {
      const pattern = normalizePattern(input.pattern);
      if (pattern.length < 2) throw new StoreError(BAD_RULE);
      // Troca a regra com o mesmo texto: apaga a antiga e cria a nova.
      const { error: delError } = await supabase.from("import_rules").delete().eq("kind", input.kind).eq("pattern", pattern);
      if (delError) fail(delError);
      const { data, error } = await supabase.from("import_rules").insert({ pattern, kind: input.kind, category_id: input.categoryId })
        .select(IMPORT_RULE_COLUMNS).single<ImportRuleRow>();
      if (error || !data) fail(error);
      return fromImportRuleRow(data);
    },
    async deleteImportRule(id) {
      const { error } = await supabase.from("import_rules").delete().eq("id", id);
      if (error) fail(error);
    },
  };
}

// ---------------------------------------------------------------- Navegador (modo demonstração)

const KEY = "poupabem-demo-v2";
type LocalData = {
  categories: Category[]; transactions: Transaction[]; recurring: RecurringRule[]; goals: Goal[]; goalEntries: GoalEntry[]; accounts: Account[];
  transfers: Transfer[];
  importRules: ImportRule[];
  savedSearches: SavedSearch[];
  trash: TrashBatch[];
  weeklyLimit?: number | null;
  weeklyLimitHistory?: LimitChange[];
};

function demoData(): LocalData {
  const categories: Category[] = DEFAULT_CATEGORIES.map(c => ({ ...c, id: crypto.randomUUID(), monthlyLimit: null, weeklyLimit: null }));
  const id = (name: string, kind: Kind) => categories.find(c => c.name === name && c.kind === kind)!.id;
  return {
    categories,
    recurring: [],
    goals: [],
    goalEntries: [],
    accounts: [],
    transfers: [],
    importRules: [],
    savedSearches: [],
    trash: [],
    transactions: [
      { id: crypto.randomUUID(), title: "Salário", categoryId: id("Salário", "income"), date: "2026-12-02", amount: 4800, kind: "income", recurringId: null, accountId: null, installment: null, receipt: null },
      { id: crypto.randomUUID(), title: "Supermercado", categoryId: id("Alimentação", "expense"), date: "2026-12-02", amount: 286.4, kind: "expense", recurringId: null, accountId: null, installment: null, receipt: null },
      { id: crypto.randomUUID(), title: "Internet", categoryId: id("Moradia", "expense"), date: "2026-12-01", amount: 109.9, kind: "expense", recurringId: null, accountId: null, installment: null, receipt: null },
      { id: crypto.randomUUID(), title: "Freelance", categoryId: id("Renda extra", "income"), date: "2026-11-29", amount: 650, kind: "income", recurringId: null, accountId: null, installment: null, receipt: null },
    ],
  };
}

export function localStore(): Store {
  let data: LocalData | null = null;
  const read = (): LocalData => {
    if (data) return data;
    try { data = JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { data = null; }
    if (!data) data = demoData();
    data.categories = data.categories.map(c => ({ ...c, monthlyLimit: c.monthlyLimit ?? null, weeklyLimit: c.weeklyLimit ?? null }));
    data.recurring ??= [];
    data.goals ??= [];
    data.goalEntries ??= [];
    data.accounts = (data.accounts ?? []).map(a => ({ ...a, kind: a.kind ?? "account", closingDay: a.closingDay ?? null, dueDay: a.dueDay ?? null }));
    data.transfers ??= [];
    data.importRules ??= [];
    data.savedSearches = (data.savedSearches ?? []).map(x => ({ ...x, name: x.name ?? null, isDefault: x.isDefault ?? false }));
    // Some da lixeira o que passou de 30 dias.
    data.trash = (data.trash ?? []).filter(b => inTrashWindow(b));
    data.recurring = data.recurring.map(r => ({ ...r, accountId: r.accountId ?? null }));
    data.transactions = data.transactions.map(t => ({ ...t, recurringId: t.recurringId ?? null, accountId: t.accountId ?? null, installment: t.installment ?? null, receipt: t.receipt ?? null }));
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
              amount: rule.amount, kind: rule.kind, recurringId: rule.id, accountId: rule.accountId, installment: null, receipt: null,
            });
          }
          rule.lastGenerated = occ.month;
        }
      }
      write();
      return {
        categories: [...d.categories], transactions: [...d.transactions], recurring: d.recurring.map(r => ({ ...r })),
        goals: d.goals.map(g => ({ ...g })), goalEntries: [...d.goalEntries], accounts: d.accounts.map(a => ({ ...a })),
        transfers: [...d.transfers], importRules: d.importRules.map(r => ({ ...r })),
        savedSearches: d.savedSearches.map(x => ({ ...x })),
        trash: d.trash.map(b => ({ ...b, items: b.items.map(t => ({ ...t })) })),
        weeklyLimit: d.weeklyLimit ?? null,
        weeklyLimitHistory: (d.weeklyLimitHistory ?? []).map(h => ({ ...h })),
      };
    },
    async saveTransaction(input) {
      const d = read();
      const previous = d.transactions.find(t => t.id === input.id);
      const saved: Transaction = {
        ...input, id: input.id ?? crypto.randomUUID(), recurringId: previous?.recurringId ?? null, installment: previous?.installment ?? null,
        split: previous?.split ?? null,
      };
      d.transactions = [saved, ...d.transactions.filter(t => t.id !== saved.id)];
      write();
      return saved;
    },
    async trashTransactions(ids) {
      const d = read();
      const items = d.transactions.filter(t => ids.includes(t.id));
      if (!items.length || items.length !== new Set(ids).size) throw new StoreError(TRASH_STALE);
      const entry: TrashBatch = { batch: crypto.randomUUID(), deletedAt: new Date().toISOString(), items };
      d.transactions = d.transactions.filter(t => !ids.includes(t.id));
      d.trash.unshift(entry);
      write();
      return { ...entry, items: [] };
    },
    async restoreTrash(batch) {
      const d = read();
      const entry = d.trash.find(b => b.batch === batch);
      if (!entry) throw new StoreError(TRASH_GONE);
      if (entry.items.some(t => !d.categories.some(c => c.id === t.categoryId))) throw new StoreError(RESTORE_FAILED);
      const back = entry.items.map(t => ({ ...t, accountId: t.accountId && d.accounts.some(a => a.id === t.accountId) ? t.accountId : null }));
      d.transactions = [...back, ...d.transactions];
      d.trash = d.trash.filter(b => b.batch !== batch);
      write();
      return back.map(t => ({ ...t }));
    },
    async purgeTrash(batch) {
      const d = read();
      d.trash = batch ? d.trash.filter(b => b.batch !== batch) : [];
      write();
    },
    async recategorize(ids, categoryId) {
      const d = read();
      const cat = d.categories.find(c => c.id === categoryId);
      if (!cat) throw new StoreError(OFFLINE);
      const set = new Set(ids);
      d.transactions = d.transactions.map(t => (set.has(t.id) && t.kind === cat.kind ? { ...t, categoryId } : t));
      write();
    },
    async reassignAccount(ids, accountId) {
      const d = read();
      if (accountId && !d.accounts.some(a => a.id === accountId)) throw new StoreError(OFFLINE);
      const set = new Set(ids);
      d.transactions = d.transactions.map(t => (set.has(t.id) ? { ...t, accountId } : t));
      write();
    },
    async importTransactions(inputs) {
      const d = read();
      const created: Transaction[] = inputs.map(t => ({ ...t, id: crypto.randomUUID(), recurringId: null, installment: null, receipt: null }));
      d.transactions.push(...created);
      write();
      return created;
    },
    async uploadReceipt(image) {
      // Demonstração: a foto fica no navegador, em texto (data URL).
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(new StoreError(RECEIPT_FAILED));
        r.readAsDataURL(image);
      });
      const path = `demo/${crypto.randomUUID()}`;
      try {
        const all = JSON.parse(localStorage.getItem(DEMO_RECEIPTS) ?? "{}");
        all[path] = dataUrl;
        localStorage.setItem(DEMO_RECEIPTS, JSON.stringify(all));
      } catch {
        throw new StoreError("Sem espaço no navegador para mais fotos. Remova algumas ou use uma conta online.");
      }
      return path;
    },
    async receiptUrl(path) {
      try {
        const url = JSON.parse(localStorage.getItem(DEMO_RECEIPTS) ?? "{}")[path];
        if (url) return url;
      } catch { /* sem armazenamento */ }
      throw new StoreError(RECEIPT_MISSING);
    },
    async removeReceipt(path) {
      try {
        const all = JSON.parse(localStorage.getItem(DEMO_RECEIPTS) ?? "{}");
        delete all[path];
        localStorage.setItem(DEMO_RECEIPTS, JSON.stringify(all));
      } catch { /* sem armazenamento */ }
    },
    async createInstallments(input, count) {
      const d = read();
      const group = crypto.randomUUID();
      const created: Transaction[] = splitInstallments(input, count).map(({ number, ...p }) => ({
        ...p, id: crypto.randomUUID(), recurringId: null, installment: { group, number, total: count },
      }));
      d.transactions.push(...created);
      write();
      return created;
    },
    async saveSplit({ parts, replaceIds, ...common }) {
      const d = read();
      const replaced = d.transactions.filter(t => replaceIds.includes(t.id) && !t.installment);
      if (replaced.length !== replaceIds.length) throw new StoreError(SPLIT_STALE);
      const ok = parts.length >= 1 && parts.length <= 10 && new Set(parts.map(p => p.categoryId)).size === parts.length &&
        parts.every(p => p.amount > 0 && d.categories.some(c => c.id === p.categoryId && c.kind === common.kind));
      if (!ok) throw new StoreError(OFFLINE);
      const group = parts.length > 1 ? crypto.randomUUID() : null;
      const recurringId = replaced.find(t => t.recurringId)?.recurringId ?? null;
      const created: Transaction[] = parts.map(p => ({
        ...common, categoryId: p.categoryId, amount: p.amount, id: crypto.randomUUID(), recurringId, installment: null, split: group,
      }));
      d.transactions = [...created, ...d.transactions.filter(t => !replaceIds.includes(t.id))];
      write();
      return created;
    },
    async createCategory(name, kind) {
      if (findDuplicate(name, kind)) throw new StoreError(DUPLICATE);
      const created: Category = { id: crypto.randomUUID(), name: normalizeName(name), kind, monthlyLimit: null, weeklyLimit: null };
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
      if (patch.weeklyLimit !== undefined) cat.weeklyLimit = cat.kind === "expense" ? patch.weeklyLimit : null;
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
      d.importRules = d.importRules.filter(r => r.categoryId !== id);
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
    async createGoal(input) {
      const goal: Goal = { ...input, name: normalizeName(input.name), id: crypto.randomUUID() };
      read().goals.push(goal);
      write();
      return { ...goal };
    },
    async updateGoal(id, input) {
      const goal = read().goals.find(g => g.id === id);
      if (!goal) throw new StoreError(OFFLINE);
      Object.assign(goal, input, { name: normalizeName(input.name) });
      write();
      return { ...goal };
    },
    async deleteGoal(id) {
      const d = read();
      d.goals = d.goals.filter(g => g.id !== id);
      d.goalEntries = d.goalEntries.filter(e => e.goalId !== id);
      write();
    },
    async addGoalEntry(goalId, amount, date) {
      const d = read();
      if (!d.goals.some(g => g.id === goalId)) throw new StoreError(OFFLINE);
      const total = d.goalEntries.filter(e => e.goalId === goalId).reduce((s, e) => s + e.amount, 0);
      if (total + amount < -0.001) throw new StoreError(OVERDRAWN);
      const entry: GoalEntry = { id: crypto.randomUUID(), goalId, amount, date };
      d.goalEntries.unshift(entry);
      write();
      return entry;
    },
    async deleteGoalEntry(id) {
      const d = read();
      const entry = d.goalEntries.find(e => e.id === id);
      if (!entry) return;
      const total = d.goalEntries.filter(e => e.goalId === entry.goalId && e.id !== id).reduce((s, e) => s + e.amount, 0);
      if (total < -0.001) throw new StoreError("Não dá para excluir: o total guardado ficaria negativo por causa das retiradas.");
      d.goalEntries = d.goalEntries.filter(e => e.id !== id);
      write();
    },
    async createAccount(input) {
      const d = read();
      const name = normalizeName(input.name);
      if (d.accounts.some(a => a.name.toLowerCase() === name.toLowerCase())) throw new StoreError(DUPLICATE_ACCOUNT);
      const account: Account = {
        ...input, id: crypto.randomUUID(), name,
        closingDay: input.kind === "card" ? input.closingDay : null, dueDay: input.kind === "card" ? input.dueDay : null,
      };
      d.accounts.push(account);
      write();
      return { ...account };
    },
    async updateAccount(id, input) {
      const d = read();
      const account = d.accounts.find(a => a.id === id);
      if (!account) throw new StoreError(OFFLINE);
      const name = normalizeName(input.name);
      if (d.accounts.some(a => a.id !== id && a.name.toLowerCase() === name.toLowerCase())) throw new StoreError(DUPLICATE_ACCOUNT);
      Object.assign(account, { name, opening: input.opening },
        account.kind === "card" ? { closingDay: input.closingDay, dueDay: input.dueDay } : {});
      write();
      return { ...account };
    },
    async deleteAccount(id) {
      const d = read();
      d.accounts = d.accounts.filter(a => a.id !== id);
      d.transactions = d.transactions.map(t => (t.accountId === id ? { ...t, accountId: null } : t));
      d.recurring = d.recurring.map(r => (r.accountId === id ? { ...r, accountId: null } : r));
      d.transfers = d.transfers.map(t => ({ ...t, fromId: t.fromId === id ? null : t.fromId, toId: t.toId === id ? null : t.toId }));
      write();
    },
    async saveTransfer(input) {
      const d = read();
      if (input.fromId && input.fromId === input.toId) throw new StoreError("Escolha contas diferentes.");
      const saved: Transfer = { ...input, note: cleanNote(input.note), id: input.id ?? crypto.randomUUID() };
      d.transfers = [saved, ...d.transfers.filter(t => t.id !== saved.id)];
      write();
      return saved;
    },
    async deleteTransfer(id) {
      const d = read();
      d.transfers = d.transfers.filter(t => t.id !== id);
      write();
    },
    async saveImportRule(input) {
      const d = read();
      const pattern = normalizePattern(input.pattern);
      if (pattern.length < 2) throw new StoreError(BAD_RULE);
      const rule: ImportRule = { id: crypto.randomUUID(), pattern, kind: input.kind, categoryId: input.categoryId };
      d.importRules = [...d.importRules.filter(r => !(r.kind === rule.kind && r.pattern === pattern)), rule];
      write();
      return { ...rule };
    },
    async deleteImportRule(id) {
      const d = read();
      d.importRules = d.importRules.filter(r => r.id !== id);
      write();
    },
    async saveSearch(raw) {
      const d = read();
      const query = cleanSearch(raw);
      const same = d.savedSearches.find(x => x.query === query);
      if (same) return { ...same };
      if (d.savedSearches.length >= MAX_SAVED_SEARCHES) throw new StoreError(TOO_MANY_SEARCHES);
      const created: SavedSearch = { id: crypto.randomUUID(), query, name: null, isDefault: false };
      d.savedSearches.push(created);
      write();
      return { ...created };
    },
    async deleteSearch(id) {
      const d = read();
      d.savedSearches = d.savedSearches.filter(x => x.id !== id);
      write();
    },
    async renameSearch(id, raw) {
      const d = read();
      const item = d.savedSearches.find(x => x.id === id);
      if (!item) throw new StoreError("Essa busca salva não existe mais. Recarregue a página.");
      item.name = cleanSearchName(raw);
      write();
      return { ...item };
    },
    async setDefaultSearch(id) {
      const d = read();
      if (id && !d.savedSearches.some(x => x.id === id)) throw new StoreError("Essa busca salva não existe mais. Recarregue a página.");
      for (const x of d.savedSearches) x.isDefault = x.id === id;
      write();
    },
    async reorderSearches(ids) {
      const d = read();
      const byId = new Map(d.savedSearches.map(x => [x.id, x]));
      if (ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) throw new StoreError(SEARCHES_CHANGED);
      d.savedSearches = ids.map(id => byId.get(id)!);
      write();
    },
    async saveWeeklyLimit(raw) {
      const d = read();
      d.weeklyLimit = checkWeeklyLimit(raw);
      d.weeklyLimitHistory = recordLimit(d.weeklyLimitHistory ?? [], todayLocal(), d.weeklyLimit);
      write();
      return d.weeklyLimit;
    },
  };
}
