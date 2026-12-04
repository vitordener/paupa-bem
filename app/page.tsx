"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowDownLeft, ArrowUp, Minus, ArrowLeftRight, ArrowUpRight, CalendarRange, ChevronLeft, ChevronRight, Download, Pin, WandSparkles, FileText, SlidersHorizontal, Home as HomeIcon, Paperclip, Bell, FileUp,
  ChartPie, Check, Landmark, LayoutDashboard, ListChecks, LogOut, Pencil, Trash2, PiggyBank, Plus, Repeat, Search, Sparkles, Split, Star, Tags, TrendingUp, Wallet, X,
} from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { authLinkError, hasSupabaseConfig, openedFromRecoveryLink, supabase } from "@/lib/supabase";
import {
  ALL, NO_FILTERS, accountBalances, byDateDesc, cardStatement, countFilters, currentMonth, greetingFor, money, matchesFilters, monthEnd, monthLabel, monthName, shiftMonth, sortCategories, sumBy, todayLocal,
  type Account, type AccountInput, type Category, type CategoryPatch, type Goal, type GoalEntry, type GoalInput, type Kind, type ListFilters, type Period, type RecurringInput, type RecurringPatch, type RecurringRule,
  type SplitInput, type Transaction, type TransactionInput, type Transfer, type TransferInput,
} from "@/lib/finance";
import { cleanSearch, localStore, MAX_SAVED_SEARCHES, MAX_SEARCH_NAME, StoreError, supabaseStore, type SavedSearch, type Store, type TrashBatch } from "@/lib/store";
import AuthScreen, { NewPasswordScreen } from "@/app/components/AuthScreen";
import BudgetPanel from "@/app/components/BudgetPanel";
import CategoryBreakdown from "@/app/components/CategoryBreakdown";
import CategoryManager from "@/app/components/CategoryManager";
import RecurringManager from "@/app/components/RecurringManager";
import UpcomingPanel from "@/app/components/UpcomingPanel";
import AccountsPanel from "@/app/components/AccountsPanel";
import AccountManager from "@/app/components/AccountManager";
import { buildCsv, csvFilename, downloadCsv, type CsvRow } from "@/lib/csv";
import ListFiltersPanel from "@/app/components/ListFiltersPanel";
import ImportModal from "@/app/components/ImportModal";
import type { ImportRule } from "@/lib/statement";
import NotificationsModal from "@/app/components/NotificationsModal";
import { recordLimit, type LimitChange } from "@/lib/week";
import RuleOffer, { suggestRules, type RuleOfferData } from "@/app/components/RuleOffer";
import ThemeToggle from "@/app/components/ThemeToggle";
import InstallPrompt from "@/app/components/InstallPrompt";
import EvolutionChart from "@/app/components/EvolutionChart";
import AnnualReport from "@/app/components/AnnualReport";
import TransferModal from "@/app/components/TransferModal";
import GoalsPanel from "@/app/components/GoalsPanel";
import WeekPanel from "@/app/components/WeekPanel";
import GoalForm from "@/app/components/GoalForm";
import GoalDetail from "@/app/components/GoalDetail";
import TransactionModal from "@/app/components/TransactionModal";
import UndoToast from "@/app/components/UndoToast";
import TrashModal from "@/app/components/TrashModal";
import { matchSearch, parseSearch, previousRange, totalsByCategory, withoutPeriod } from "@/lib/search";

type ListItem = { type: "tx"; t: Transaction } | { type: "tr"; tr: Transfer };
const itemDate = (item: ListItem) => (item.type === "tx" ? item.t.date : item.tr.date);

// Banco (Supabase) quando configurado; senão, modo demonstração no navegador.
const store: Store = supabase ? supabaseStore(supabase) : localStore();

export default function Home() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recurring, setRecurring] = useState<RecurringRule[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  // Conta escolhida no painel de contas (filtra a lista).
  const [accountFilter, setAccountFilter] = useState<string | null>(null);
  const [accountManager, setAccountManager] = useState(false);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  // Transferência: null = fechada; "new" = nova; ou a transferência em edição.
  const [transferForm, setTransferForm] = useState<null | "new" | Transfer>(null);
  // Pagamento de fatura: transferência já preenchida para o cartão.
  const [payPrefill, setPayPrefill] = useState<null | { toId: string; amount: number; note: string }>(null);
  const [goalEntries, setGoalEntries] = useState<GoalEntry[]>([]);
  // Metas: formulário (null = fechado; "new" = nova; ou a meta em edição) e meta aberta (guardar/retirar).
  const [goalForm, setGoalForm] = useState<null | "new" | Goal>(null);
  const [openGoalId, setOpenGoalId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [searchFocus, setSearchFocus] = useState(false);
  const [notifications, setNotifications] = useState(false);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState(false);
  const [importRules, setImportRules] = useState<ImportRule[]>([]);
  const [savedSearches, setSavedSearches] = useState<SavedSearch[]>([]);
  const [weeklyLimit, setWeeklyLimit] = useState<number | null>(null);
  const [limitHistory, setLimitHistory] = useState<LimitChange[]>([]);
  const [ruleOffer, setRuleOffer] = useState<RuleOfferData | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  // Atalho sendo renomeado (o campo aparece no lugar do botão).
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const renameBusy = useRef(false);
  // Última exclusão, que ainda dá para desfazer pelo aviso (e fica 30 dias na lixeira).
  // batch: exclusão (volta da lixeira); revert: mudança em vários (volta os valores de antes).
  const [undo, setUndo] = useState<{ key: number; message: string; batch?: string; revert?: () => Promise<void> } | null>(null);
  const [trash, setTrash] = useState<TrashBatch[]>([]);
  const [trashOpen, setTrashOpen] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [filters, setFilters] = useState<ListFilters>(NO_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // Modo de seleção: escolher vários lançamentos para excluir de uma vez.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectError, setSelectError] = useState("");
  const [period, setPeriod] = useState<Period>(currentMonth);
  // Categoria escolhida no gráfico de gastos (filtra a lista).
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  // Formulário de lançamento: null = fechado; "new" = novo; "new-recurring" = novo já repetindo; ou o lançamento em edição.
  const [form, setForm] = useState<null | "new" | "new-recurring" | Transaction>(null);
  // Janela de recorrentes: null = fechada; { focusId } = aberta (opcionalmente editando uma regra).
  const [rulesManager, setRulesManager] = useState<null | { focusId: string | null }>(null);
  // Janela de categorias: null = fechada; { limitFor } = aberta (opcionalmente já no limite de uma categoria).
  const [manager, setManager] = useState<null | { limitFor: string | null }>(null);
  // Data/hora só é definida no navegador, para o cabeçalho refletir o horário local do usuário.
  const [now, setNow] = useState<Date | null>(null);
  // Sessão de login (só existe no modo Supabase).
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!hasSupabaseConfig);
  // Usuário chegou pelo link "Esqueci minha senha" e precisa definir uma nova.
  const [recovering, setRecovering] = useState(openedFromRecoveryLink);
  const [passwordChanged, setPasswordChanged] = useState(false);
  const userId = session?.user.id;
  const userEmail = session?.user.email ?? "";

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Ao tocar na notificação do resumo, o app abre em /?mes=AAAA-MM: mostra esse mês.
  useEffect(() => {
    const url = new URL(window.location.href);
    const month = url.searchParams.get("mes");
    if (!month) return;
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) setPeriod(month);
    url.searchParams.delete("mes");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);

  // Acompanha login/logout.
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      if (event === "SIGNED_OUT") setRecovering(false);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Carrega categorias e lançamentos (de novo a cada troca de usuário).
  useEffect(() => {
    setTransactions([]);
    setCategories([]);
    setRecurring([]);
    setGoals([]);
    setGoalEntries([]);
    setAccounts([]);
    setTransfers([]);
    setImportRules([]);
    setAccountFilter(null);
    setCategoryFilter(null);
    setLoaded(false);
    setLoadError("");
    if (hasSupabaseConfig && !userId) return;
    let cancelled = false;
    store.load()
      .then(data => {
        if (cancelled) return;
        setCategories(data.categories);
        setTransactions(data.transactions);
        setRecurring(data.recurring);
        setGoals(data.goals);
        setGoalEntries(data.goalEntries);
        setAccounts(data.accounts);
        setTransfers(data.transfers);
        setImportRules(data.importRules);
        setSavedSearches(data.savedSearches);
        // Atalho padrão: a lista já abre filtrada (se ainda não houver busca digitada).
        const preferred = data.savedSearches.find(x => x.isDefault);
        if (preferred) setSearch(prev => prev || preferred.query);
        setWeeklyLimit(data.weeklyLimit);
        setLimitHistory(data.weeklyLimitHistory);
        setTrash(data.trash);
      })
      .catch(() => { if (!cancelled) setLoadError("Não foi possível carregar seus dados. Recarregue a página para tentar de novo."); })
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [userId]);

  const categoryNames = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories]);
  const savedBy = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of goalEntries) map.set(e.goalId, (map.get(e.goalId) ?? 0) + e.amount);
    return map;
  }, [goalEntries]);
  const balances = useMemo(() => accountBalances(accounts, transactions, transfers), [accounts, transactions, transfers]);
  const statements = useMemo(() => {
    const today = todayLocal();
    return new Map(accounts.filter(a => a.kind === "card")
      .map(a => [a.id, cardStatement(a, balances.get(a.id) ?? a.opening, transactions, today)]));
  }, [accounts, balances, transactions]);
  const accountNames = useMemo(() => new Map(accounts.map(a => [a.id, a.name])), [accounts]);
  const accountUsage = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of transactions) if (t.accountId) map.set(t.accountId, (map.get(t.accountId) ?? 0) + 1);
    return map;
  }, [transactions]);
  const unassigned = transactions.filter(t => !t.accountId).length;
  // Conta sugerida no formulário: a do filtro, senão a do último lançamento, senão a primeira.
  const defaultAccountId = accountFilter
    ?? transactions.find(t => t.accountId && accountNames.has(t.accountId))?.accountId
    ?? accounts[0]?.id ?? null;
  const nameOf = (id: string) => categoryNames.get(id) ?? "Sem categoria";

  // Lançamentos do período escolhido (mês ou tudo).
  const inPeriod = useMemo(
    () => (period === ALL ? transactions : transactions.filter(t => t.date.startsWith(period))),
    [transactions, period],
  );
  const income = useMemo(() => sumBy(inPeriod, "income"), [inPeriod]);
  const expenses = useMemo(() => sumBy(inPeriod, "expense"), [inPeriod]);
  const balance = income - expenses;
  // Saldo acumulado de tudo até o fim do mês escolhido.
  const accumulated = useMemo(() => {
    const upTo = period === ALL ? transactions : transactions.filter(t => t.date.slice(0, 7) <= period);
    return sumBy(upTo, "income") - sumBy(upTo, "expense");
  }, [transactions, period]);
  const previousMonth = period === ALL ? null : shiftMonth(period, -1);
  const inPreviousMonth = useMemo(
    () => (previousMonth ? transactions.filter(t => t.date.startsWith(previousMonth)) : null),
    [transactions, previousMonth],
  );
  const term = search.trim();
  const parsedSearch = useMemo(() => parseSearch(search), [search]);
  const accountLabel = (id: string | null) => (id ? accountNames.get(id) ?? "Conta excluída" : "Conta excluída");
  // Busca com período ("este mês", "últimos 30 dias"): vale o período da busca, não o mês escolhido.
  const searchPeriod = parsedSearch.period;
  const shortDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}${d.slice(0, 4) === todayLocal().slice(0, 4) ? "" : `/${d.slice(0, 4)}`}`;
  const searchPeriodText = !searchPeriod || searchPeriod.from > searchPeriod.to ? ""
    : searchPeriod.from === searchPeriod.to ? shortDate(searchPeriod.from) : `${shortDate(searchPeriod.from)} a ${shortDate(searchPeriod.to)}`;
  const txSearchItem = (t: Transaction) => ({
    text: `${t.title} ${nameOf(t.categoryId)} ${t.accountId ? accountLabel(t.accountId) : ""} ${t.installment ? `parcela ${t.installment.number}/${t.installment.total}` : ""} ${t.split ? "dividida" : ""}`,
    kind: t.kind, amount: t.amount, date: t.date,
  });
  const visibleTx: ListItem[] = (searchPeriod ? transactions : inPeriod)
    .filter(t =>
      (!categoryFilter || t.categoryId === categoryFilter) &&
      (!accountFilter || t.accountId === accountFilter) &&
      matchesFilters(t.kind, t.amount, t.date, filters) &&
      matchSearch(parsedSearch, txSearchItem(t)))
    .map(t => ({ type: "tx", t }));
  // Transferências não têm categoria: somem quando há filtro de categoria.
  const visibleTr: ListItem[] = categoryFilter ? [] : transfers
    .filter(tr =>
      (period === ALL || !!searchPeriod || tr.date.startsWith(period)) &&
      (!accountFilter || tr.fromId === accountFilter || tr.toId === accountFilter) &&
      matchesFilters("transfer", tr.amount, tr.date, filters) &&
      matchSearch(parsedSearch, {
        text: `transferência ${tr.note ?? ""} ${accountLabel(tr.fromId)} ${accountLabel(tr.toId)}`,
        kind: "transfer", amount: tr.amount, date: tr.date,
      }))
    .map(tr => ({ type: "tr", tr }));
  const visible = [...visibleTx, ...visibleTr].sort((a, b) => itemDate(b).localeCompare(itemDate(a)));
  const listed = showAll ? visible : visible.slice(0, 8);

  /** Baixa o que está na lista (período, filtros e busca), do mais antigo ao mais novo. */
  function exportCsv() {
    const rows: CsvRow[] = [...visible].reverse().map(item => item.type === "tx"
      ? {
          date: item.t.date, title: item.t.title, type: item.t.kind === "income" ? "Receita" : "Despesa",
          category: nameOf(item.t.categoryId), account: item.t.accountId ? accountLabel(item.t.accountId) : "",
          amount: item.t.kind === "income" ? item.t.amount : -item.t.amount,
          installment: item.t.installment ? `${item.t.installment.number}/${item.t.installment.total}` : "",
        }
      : {
          date: item.tr.date, title: item.tr.note || "Transferência", type: "Transferência", category: "",
          account: `${accountLabel(item.tr.fromId)} → ${accountLabel(item.tr.toId)}`, amount: item.tr.amount, installment: "",
        });
    downloadCsv(csvFilename(searchPeriodText ? searchPeriodText.replace(/\//g, "-") : period === ALL ? "todo o período" : monthLabel(period)), buildCsv(rows));
  }

  const filterCount = countFilters(filters);
  // Resumo do que está na lista quando ela está filtrada (transferências não entram nas somas).
  const listFiltered = filterCount > 0 || !!term || !!categoryFilter || !!accountFilter;
  const listIncome = visible.reduce((s, i) => s + (i.type === "tx" && i.t.kind === "income" ? i.t.amount : 0), 0);
  const listExpense = visible.reduce((s, i) => s + (i.type === "tx" && i.t.kind === "expense" ? i.t.amount : 0), 0);
  // Resumo por categoria do que a lista mostra (busca, filtros, conta).
  const [catSummary, setCatSummary] = useState(false);
  const listTotals = totalsByCategory(visibleTx.flatMap(i => (i.type === "tx" ? [i.t] : [])));
  // Comparação com o período anterior: precisa de um intervalo de datas fechado (mês escolhido, período da busca
  // ou datas dos filtros) e de uma busca que não fixe datas ("novembro", "15/11").
  const compare = (() => {
    if (!catSummary) return null;
    let from: string | null = null, to: string | null = null;
    if (searchPeriod) { from = searchPeriod.from; to = searchPeriod.to; }
    else if (period !== ALL) { from = `${period}-01`; to = monthEnd(period); }
    if (filters.from && (!from || filters.from > from)) from = filters.from;
    if (filters.to && (!to || filters.to < to)) to = filters.to;
    const rest = withoutPeriod(parsedSearch);
    if (!from || !to || from > to || rest.fixedDate) return null;
    const prev = previousRange(from, to);
    const noDates = { ...filters, from: null, to: null };
    const items = transactions.filter(t =>
      t.date >= prev.from && t.date <= prev.to &&
      (!accountFilter || t.accountId === accountFilter) &&
      matchesFilters(t.kind, t.amount, t.date, noDates) &&
      matchSearch(rest, txSearchItem(t)));
    const totals = totalsByCategory(items);
    const byKey = new Map([...totals.expense, ...totals.income].map(r => [r.categoryId, r.amount]));
    return { label: prev.label, byKey, totals };
  })();
  const canSummarize = listTotals.expense.length + listTotals.income.length > 0;

  function changeFilters(next: ListFilters) {
    setFilters(next);
    setShowAll(false);
  }

  function changePeriod(next: Period) {
    setPeriod(next);
    // As datas do filtro valem dentro do período: trocar de período as limpa.
    if (filters.from || filters.to) setFilters(f => ({ ...f, from: null, to: null }));
    setShowAll(false);
  }

  function changeAccountFilter(next: string | null) {
    setAccountFilter(next);
    setShowAll(false);
  }

  function changeCategoryFilter(next: string | null) {
    setCategoryFilter(next);
    setShowAll(false);
  }

  // ---- Ações (os erros sobem para os formulários, que mostram a mensagem) ----

  // Fotos de comprovante: as funções não mudam entre renderizações (o campo usa getUrl como dependência).
  const receipts = useMemo(() => ({
    upload: (image: Blob) => store.uploadReceipt(image),
    url: (path: string) => store.receiptUrl(path),
    remove: (path: string) => store.removeReceipt(path),
  }), []);

  /** Apaga a foto se nenhum lançamento restante (nem da lixeira) a usa (parcelas compartilham a mesma foto). */
  function releaseReceipts(paths: (string | null)[], remaining: Transaction[], trashLeft: TrashBatch[] = trash) {
    for (const path of new Set(paths)) {
      if (path && !remaining.some(t => t.receipt === path) && !trashLeft.some(b => b.items.some(t => t.receipt === path))) {
        store.removeReceipt(path).catch(() => {});
      }
    }
  }

  /** Exclui (vai para a lixeira) e mostra o aviso de desfazer. */
  async function trashItems(removed: Transaction[], message: string) {
    const entry = await store.trashTransactions(removed.map(t => t.id));
    const ids = new Set(removed.map(t => t.id));
    setTransactions(prev => prev.filter(t => !ids.has(t.id)));
    setTrash(prev => [{ ...entry, items: removed }, ...prev]);
    setUndo({ key: Date.now(), message, batch: entry.batch });
    setForm(null);
  }

  /** Tira um lote da lixeira (pelo aviso ou pela lixeira). */
  async function restoreBatch(batch: string) {
    const back = await store.restoreTrash(batch);
    const ids = new Set(back.map(t => t.id));
    setTrash(prev => prev.filter(b => b.batch !== batch));
    setUndo(prev => (prev?.batch === batch ? null : prev));
    setTransactions(prev => [...back, ...prev.filter(t => !ids.has(t.id))].sort(byDateDesc));
    return back;
  }

  /** Apaga de vez (um lote ou a lixeira inteira) e as fotos que ficaram sem uso. */
  async function purgeTrash(batch: string | null) {
    await store.purgeTrash(batch);
    const gone = trash.filter(b => batch === null || b.batch === batch);
    const left = batch === null ? [] : trash.filter(b => b.batch !== batch);
    setTrash(left);
    setUndo(prev => (prev && (batch === null || prev.batch === batch) ? null : prev));
    releaseReceipts(gone.flatMap(b => b.items.map(t => t.receipt)), transactions, left);
  }

  const shortTitle = (title: string) => (title.length > 40 ? `${title.slice(0, 39)}…` : title);

  async function saveTransaction(input: TransactionInput) {
    const previous = input.id ? transactions.find(t => t.id === input.id) : undefined;
    const saved = await store.saveTransaction(input);
    if (previous?.receipt && previous.receipt !== saved.receipt) {
      releaseReceipts([previous.receipt], transactions.map(t => (t.id === saved.id ? saved : t)));
    }
    setTransactions(prev => [saved, ...prev.filter(t => t.id !== saved.id)].sort(byDateDesc));
    setForm(null);
    // Se o lançamento caiu em outro mês, mostra esse mês para a pessoa ver o que salvou.
    if (period !== ALL && !saved.date.startsWith(period)) changePeriod(saved.date.slice(0, 7));
  }

  async function importTransactions(inputs: TransactionInput[]) {
    const created = await store.importTransactions(inputs);
    setTransactions(prev => [...created, ...prev].sort(byDateDesc));
    // Mostra o mês mais recente do extrato.
    const latest = created.map(t => t.date).sort().at(-1);
    if (latest && period !== ALL && !latest.startsWith(period)) changePeriod(latest.slice(0, 7));
  }

  async function recategorize(ids: string[], categoryId: string) {
    await store.recategorize(ids, categoryId);
    const set = new Set(ids);
    setTransactions(prev => prev.map(t => (set.has(t.id) ? { ...t, categoryId } : t)));
  }

  async function saveImportRule(input: Omit<ImportRule, "id">) {
    const saved = await store.saveImportRule(input);
    setImportRules(prev => [...prev.filter(r => !(r.kind === saved.kind && r.pattern === saved.pattern)), saved]);
    return saved;
  }

  const currentSearch = cleanSearch(search);
  const savedCurrent = savedSearches.find(x => x.query === currentSearch);

  async function saveCurrentSearch() {
    setSearchError("");
    try {
      const saved = await store.saveSearch(currentSearch);
      setSavedSearches(prev => (prev.some(x => x.id === saved.id) ? prev : [...prev, saved]));
    } catch (e) {
      setSearchError(e instanceof StoreError ? e.message : "Não foi possível salvar a busca agora.");
    }
  }

  async function deleteSavedSearch(item: SavedSearch) {
    setSearchError("");
    try {
      await store.deleteSearch(item.id);
      setSavedSearches(prev => prev.filter(x => x.id !== item.id));
    } catch (e) {
      setSearchError(e instanceof StoreError ? e.message : "Não foi possível apagar a busca agora.");
    }
  }

  const [searchInfo, setSearchInfo] = useState("");
  async function toggleDefaultSearch(item: SavedSearch) {
    const next = item.isDefault ? null : item.id;
    setSearchError("");
    setSearchInfo("");
    try {
      await store.setDefaultSearch(next);
      setSavedSearches(prev => prev.map(x => ({ ...x, isDefault: x.id === next })));
      setSearchInfo(next ? `A lista vai abrir com “${item.name ?? item.query}”.` : "A lista volta a abrir sem filtro.");
    } catch (e) {
      setSearchError(e instanceof StoreError ? e.message : "Não foi possível mudar o atalho padrão agora.");
    }
  }

  /** Move o atalho uma posição para a esquerda (-1) ou direita (+1). Mostra na hora e volta se não salvar. */
  async function moveSavedSearch(item: SavedSearch, step: -1 | 1) {
    const before = savedSearches;
    const from = before.findIndex(x => x.id === item.id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= before.length) return;
    const next = [...before];
    [next[from], next[to]] = [next[to], next[from]];
    setSearchError("");
    setSavedSearches(next);
    try {
      await store.reorderSearches(next.map(x => x.id));
    } catch (e) {
      setSavedSearches(before);
      setSearchError(e instanceof StoreError ? e.message : "Não foi possível mudar a ordem agora.");
    }
  }

  async function finishRename(save: boolean) {
    const current = renaming;
    if (!current || renameBusy.current) return;
    const item = savedSearches.find(x => x.id === current.id);
    // Nome igual à própria busca não precisa ser guardado.
    const next = cleanSearch(current.value) === item?.query ? "" : current.value;
    if (!save || !item || (cleanSearch(next).slice(0, MAX_SEARCH_NAME).trim() || null) === item.name) {
      setRenaming(null);
      return;
    }
    renameBusy.current = true;
    setSearchError("");
    try {
      const renamed = await store.renameSearch(item.id, next);
      setSavedSearches(prev => prev.map(x => (x.id === renamed.id ? renamed : x)));
      setRenaming(null);
    } catch (e) {
      setSearchError(e instanceof StoreError ? e.message : "Não foi possível renomear agora.");
    } finally {
      renameBusy.current = false;
    }
  }

  async function deleteImportRule(id: string) {
    await store.deleteImportRule(id);
    setImportRules(prev => prev.filter(r => r.id !== id));
  }

  async function saveInstallments(input: TransactionInput, count: number) {
    const created = await store.createInstallments(input, count);
    setTransactions(prev => [...created, ...prev].sort(byDateDesc));
    setForm(null);
    if (period !== ALL && !input.date.startsWith(period)) changePeriod(input.date.slice(0, 7));
  }

  async function saveSplit(input: SplitInput) {
    const created = await store.saveSplit(input);
    const replaced = new Set(input.replaceIds);
    const remaining = [...created, ...transactions.filter(t => !replaced.has(t.id))];
    releaseReceipts(transactions.filter(t => replaced.has(t.id)).map(t => t.receipt), remaining);
    setTransactions(prev => [...created, ...prev.filter(t => !replaced.has(t.id))].sort(byDateDesc));
    setForm(null);
    if (period !== ALL && !input.date.startsWith(period)) changePeriod(input.date.slice(0, 7));
  }

  async function deleteSplit(group: string) {
    const removed = transactions.filter(t => t.split === group);
    await trashItems(removed, `Compra “${shortTitle(removed[0]?.title ?? "")}” foi para a lixeira.`);
  }

  async function deleteInstallments(group: string) {
    const removed = transactions.filter(t => t.installment?.group === group);
    await trashItems(removed, `${removed.length} parcelas de “${shortTitle(removed[0]?.title ?? "")}” foram para a lixeira.`);
  }

  /** Recarrega tudo (e gera os recorrentes que venceram). */
  async function reload() {
    const data = await store.load();
    setCategories(data.categories);
    setTransactions(data.transactions);
    setRecurring(data.recurring);
    setAccounts(data.accounts);
    setTransfers(data.transfers);
  }

  async function saveRecurring(input: RecurringInput) {
    await store.createRecurring(input);
    await reload();
    setForm(null);
  }

  async function updateRecurring(id: string, patch: RecurringPatch) {
    await store.updateRecurring(id, patch);
    await reload();
  }

  async function deleteRecurring(id: string) {
    await store.deleteRecurring(id);
    await reload();
  }

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
    setSelectError("");
  }

  /** Marca ou desmarca; parte de compra dividida vai junto com as outras partes. */
  function toggleSelected(t: Transaction) {
    const group = t.split ? transactions.filter(x => x.split === t.split).map(x => x.id) : [t.id];
    setSelected(prev => {
      const next = new Set(prev);
      const on = !prev.has(t.id);
      for (const id of group) { if (on) next.add(id); else next.delete(id); }
      return next;
    });
  }

  /** Agrupa por valor antigo, para desfazer com poucas chamadas. */
  function groupBy<T>(items: Transaction[], key: (t: Transaction) => T) {
    const map = new Map<T, string[]>();
    for (const t of items) map.set(key(t), [...(map.get(key(t)) ?? []), t.id]);
    return map;
  }

  async function changeSelectedCategory(categoryId: string) {
    const chosen = transactions.filter(t => selected.has(t.id));
    const items = chosen.filter(t => !t.split && t.categoryId !== categoryId);
    const skipped = chosen.filter(t => t.split).length;
    const cat = categories.find(c => c.id === categoryId);
    if (!cat || !items.length) { stopSelecting(); return; }
    setSelectError("");
    try {
      const before = groupBy(items, t => t.categoryId);
      await recategorize(items.map(t => t.id), categoryId);
      const n = items.length;
      setUndo({
        key: Date.now(),
        message: `${n === 1 ? "1 lançamento foi" : `${n} lançamentos foram`} para “${shortTitle(cat.name)}”.${skipped ? " Compras divididas ficaram de fora." : ""}`,
        revert: async () => { setRuleOffer(null); for (const [old, ids] of before) await recategorize(ids, old); },
      });
      // Oferece uma regra para os próximos extratos virem já nessa categoria.
      const suggestions = suggestRules(items, cat.kind, cat.id, importRules, nameOf);
      setRuleOffer(suggestions.length ? { kind: cat.kind, categoryId: cat.id, categoryName: cat.name, suggestions } : null);
      stopSelecting();
    } catch (e) {
      setSelectError(e instanceof StoreError ? e.message : "Não foi possível mudar a categoria agora.");
    }
  }

  /** Regra nova aplicada aos lançamentos antigos (pela sugestão depois de mudar vários), com desfazer. */
  async function applyRuleToOld(ids: string[], categoryId: string) {
    const items = transactions.filter(t => ids.includes(t.id));
    const before = groupBy(items, t => t.categoryId);
    await recategorize(ids, categoryId);
    const n = ids.length;
    setUndo({
      key: Date.now(),
      message: `${n === 1 ? "1 lançamento antigo foi" : `${n} lançamentos antigos foram`} para “${shortTitle(nameOf(categoryId))}”.`,
      revert: async () => { for (const [old, list] of before) await recategorize(list, old); },
    });
  }

  async function changeSelectedAccount(accountId: string | null) {
    const items = transactions.filter(t => selected.has(t.id) && t.accountId !== accountId);
    if (!items.length) { stopSelecting(); return; }
    const apply = async (ids: string[], id: string | null) => {
      await store.reassignAccount(ids, id);
      const set = new Set(ids);
      setTransactions(prev => prev.map(t => (set.has(t.id) ? { ...t, accountId: id } : t)));
    };
    setSelectError("");
    try {
      const before = groupBy(items, t => t.accountId);
      await apply(items.map(t => t.id), accountId);
      const n = items.length;
      const where = accountId ? `para “${shortTitle(accountNames.get(accountId) ?? "")}”` : "para sem conta";
      setUndo({
        key: Date.now(),
        message: `${n === 1 ? "1 lançamento foi" : `${n} lançamentos foram`} ${where}.`,
        revert: async () => { for (const [old, ids] of before) await apply(ids, old); },
      });
      stopSelecting();
    } catch (e) {
      setSelectError(e instanceof StoreError ? e.message : "Não foi possível mudar a conta agora.");
    }
  }

  async function deleteSelected() {
    const removed = transactions.filter(t => selected.has(t.id));
    if (!removed.length) return;
    setSelectError("");
    try {
      await trashItems(removed, removed.length === 1
        ? `“${shortTitle(removed[0].title)}” foi para a lixeira.`
        : `${removed.length} lançamentos foram para a lixeira.`);
      stopSelecting();
    } catch (e) {
      setSelectError(e instanceof StoreError ? e.message : "Não foi possível excluir agora. Tente novamente.");
    }
  }

  async function deleteTransaction(t: Transaction) {
    await trashItems([t], `“${shortTitle(t.title)}” foi para a lixeira.`);
  }

  async function createCategory(name: string, kind: Kind) {
    const created = await store.createCategory(name, kind);
    setCategories(prev => [...prev, created]);
    return created;
  }

  async function updateCategory(id: string, patch: CategoryPatch) {
    const updated = await store.updateCategory(id, patch);
    setCategories(prev => prev.map(c => (c.id === id ? updated : c)));
  }

  async function deleteCategory(id: string, moveTo: string | null) {
    await store.deleteCategory(id, moveTo);
    setCategories(prev => prev.filter(c => c.id !== id));
    setImportRules(prev => prev.filter(r => r.categoryId !== id));
    if (moveTo) {
      setTransactions(prev => prev.map(t => (t.categoryId === id ? { ...t, categoryId: moveTo } : t)));
      setRecurring(prev => prev.map(r => (r.categoryId === id ? { ...r, categoryId: moveTo } : r)));
    }
    if (categoryFilter === id) setCategoryFilter(moveTo);
  }

  async function saveGoal(input: GoalInput) {
    if (goalForm && goalForm !== "new") {
      const updated = await store.updateGoal(goalForm.id, input);
      setGoals(prev => prev.map(g => (g.id === updated.id ? updated : g)));
      setOpenGoalId(updated.id);
    } else {
      const created = await store.createGoal(input);
      setGoals(prev => [...prev, created]);
      setOpenGoalId(created.id);
    }
    setGoalForm(null);
  }

  async function deleteGoal(goal: Goal) {
    await store.deleteGoal(goal.id);
    setGoals(prev => prev.filter(g => g.id !== goal.id));
    setGoalEntries(prev => prev.filter(e => e.goalId !== goal.id));
    setGoalForm(null);
    setOpenGoalId(null);
  }

  async function addGoalEntry(goalId: string, amount: number, date: string) {
    const entry = await store.addGoalEntry(goalId, amount, date);
    setGoalEntries(prev => [entry, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
  }

  async function deleteGoalEntry(entry: GoalEntry) {
    await store.deleteGoalEntry(entry.id);
    setGoalEntries(prev => prev.filter(e => e.id !== entry.id));
  }

  async function createAccount(input: AccountInput) {
    const created = await store.createAccount(input);
    setAccounts(prev => [...prev, created]);
  }

  async function updateAccount(id: string, input: AccountInput) {
    const updated = await store.updateAccount(id, input);
    setAccounts(prev => prev.map(a => (a.id === id ? updated : a)));
  }

  async function deleteAccount(id: string) {
    await store.deleteAccount(id);
    setAccounts(prev => prev.filter(a => a.id !== id));
    setTransactions(prev => prev.map(t => (t.accountId === id ? { ...t, accountId: null } : t)));
    setRecurring(prev => prev.map(r => (r.accountId === id ? { ...r, accountId: null } : r)));
    setTransfers(prev => prev.map(t => ({ ...t, fromId: t.fromId === id ? null : t.fromId, toId: t.toId === id ? null : t.toId })));
    if (accountFilter === id) setAccountFilter(null);
  }

  async function saveTransfer(input: TransferInput) {
    const saved = await store.saveTransfer(input);
    setTransfers(prev => [saved, ...prev.filter(t => t.id !== saved.id)]);
    setTransferForm(null);
    if (period !== ALL && !saved.date.startsWith(period)) changePeriod(saved.date.slice(0, 7));
  }

  async function deleteTransfer(t: Transfer) {
    await store.deleteTransfer(t.id);
    setTransfers(prev => prev.filter(x => x.id !== t.id));
    setTransferForm(null);
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
  }

  const weekdayLine = now
    ? now.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" }).toUpperCase()
    : " ";
  const greeting = now ? greetingFor(now) : "Olá";
  const isCurrentMonth = period === currentMonth();
  const daysLeft = isCurrentMonth && now
    ? new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate()
    : null;
  // O gráfico termina no mês atual, a não ser que o mês aberto esteja no futuro ou mais de 11 meses atrás.
  const thisMonth = currentMonth();
  const chartEnd = period === ALL ? thisMonth
    : period > thisMonth || period < shiftMonth(thisMonth, -11) ? period : thisMonth;
  const newTransactionDate = period === ALL || period === currentMonth() ? todayLocal() : `${period}-01`;

  if (supabase && !authReady) return <main className="auth-shell"><div className="loading">Carregando...</div></main>;
  if (supabase && session && recovering)
    return <NewPasswordScreen supabase={supabase} onDone={() => { setRecovering(false); setPasswordChanged(true); }} />;
  if (supabase && !session) return <AuthScreen supabase={supabase} initialError={authLinkError} />;

  const openGoal = goals.find(g => g.id === openGoalId) ?? null;
  const initial = (userEmail[0] ?? "V").toUpperCase();
  const filterName = categoryFilter ? nameOf(categoryFilter) : "";
  const accountFilterName = accountFilter ? accountNames.get(accountFilter) ?? "" : "";
  const emptyMessage = transactions.length === 0
    ? "Nenhuma movimentação ainda. Clique em “Nova movimentação” para começar."
    : filterCount > 0 ? "Nenhuma movimentação com esses filtros."
    : term ? "Nenhuma movimentação encontrada."
    : categoryFilter ? `Nenhum lançamento de ${filterName} neste período.`
    : accountFilter ? `Nenhum lançamento em ${accountFilterName} neste período.`
    : "Nenhuma movimentação neste mês.";

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">P</div><span>poupa<span>bem</span></span></div>
        <div className="workspace-label">MENU PRINCIPAL</div>
        <nav>
          <div className="nav-item active" aria-current="page"><LayoutDashboard size={18}/> Visão geral</div>
          <button type="button" className="nav-item" onClick={() => setAccountManager(true)}><Landmark size={18}/> Contas</button>
          <button type="button" className="nav-item" onClick={() => setManager({ limitFor: null })}><Tags size={18}/> Categorias</button>
          <button type="button" className="nav-item" onClick={() => setRulesManager({ focusId: null })}><Repeat size={18}/> Recorrentes</button>
          <button type="button" className="nav-item" onClick={() => document.getElementById("metas")?.scrollIntoView({ behavior: "smooth", block: "start" })}><PiggyBank size={18}/> Metas</button>
          <button type="button" className="nav-item" onClick={() => setReport(true)} disabled={!loaded || !!loadError}><CalendarRange size={18}/> Relatório anual</button>
        </nav>
        <div className="sidebar-bottom">
          {supabase && <button type="button" className="nav-item" onClick={signOut}><LogOut size={18}/> Sair</button>}
          <div className="profile"><div className="avatar">{initial}</div><div><b>Minha conta</b><small title={userEmail}>{userEmail || "Modo demonstração"}</small></div></div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><b>Visão geral</b></div>
          <div className="top-actions"><button type="button" className="icon-button" aria-label="Notificações e avisos" title="Notificações e avisos" onClick={() => setNotifications(true)}><Bell size={17}/></button><ThemeToggle /><div className="top-avatar" title={userEmail}>{initial}</div>{supabase && <button type="button" className="icon-button mobile-only" aria-label="Sair" onClick={signOut}><LogOut size={17}/></button>}</div>
        </header>
        <div className="content">
          <div className="welcome-row"><div><div className="eyebrow">{weekdayLine}</div><h1>{greeting}! 👋</h1><p>Aqui está o resumo da sua vida financeira.</p></div><div className="welcome-actions"><button type="button" className="chip report-chip" onClick={() => setReport(true)} disabled={!loaded || !!loadError}><CalendarRange size={15}/> Relatório do ano</button><button className="primary-button" onClick={() => setForm("new")} disabled={!loaded || !!loadError}><Plus size={18}/> Nova movimentação</button></div></div>

          {!hasSupabaseConfig && <div className="notice"><Sparkles size={17}/><span><b>Modo demonstração:</b> seus lançamentos ficam salvos neste navegador. Configure o Supabase para usar um banco de dados online.</span></div>}
          {loadError && <p className="form-error" role="alert">{loadError}</p>}
          <InstallPrompt />
          {passwordChanged && <div className="notice"><Sparkles size={17}/><span><b>Senha alterada!</b> Use a nova senha no próximo login.</span><button type="button" className="link-button notice-close" onClick={() => setPasswordChanged(false)} aria-label="Fechar aviso"><X size={15}/></button></div>}

          <div className="period-bar" role="group" aria-label="Período">
            <button type="button" className="icon-button" aria-label="Mês anterior"
              onClick={() => changePeriod(shiftMonth(period === ALL ? currentMonth() : period, -1))}><ChevronLeft size={18}/></button>
            <div className="period-label"><span className="eyebrow">PERÍODO</span><b>{period === ALL ? "Todo o período" : monthLabel(period)}</b></div>
            <button type="button" className="icon-button" aria-label="Próximo mês"
              onClick={() => changePeriod(shiftMonth(period === ALL ? currentMonth() : period, 1))}><ChevronRight size={18}/></button>
            <div className="period-shortcuts">
              {period !== currentMonth() && <button type="button" className="chip" onClick={() => changePeriod(currentMonth())}>Mês atual</button>}
              <button type="button" className={`chip${period === ALL ? " chip-active" : ""}`} onClick={() => changePeriod(period === ALL ? currentMonth() : ALL)}>Todo o período</button>
            </div>
          </div>

          <div className="summary-grid">
            <div className="summary-card balance-card"><div className="card-top"><span>{period === ALL ? "Saldo total" : "Saldo do mês"}</span><span className="round-icon"><Wallet size={17}/></span></div><div className={`big-number${balance < 0 ? " negative" : ""}`}>{money(balance)}</div><div className="card-foot">{period === ALL ? <span className="muted">Receitas menos despesas, desde o início</span> : <><span className="positive"><TrendingUp size={14}/> Acumulado</span><span className="accumulated">{money(accumulated)}</span><span className="muted">até o fim do mês</span></>}</div></div>
            <div className="summary-card"><div className="card-top"><span>Receitas</span><span className="round-icon green"><ArrowDownLeft size={17}/></span></div><div className="metric">{money(income)}</div><div className="card-foot"><span className="positive">Entradas registradas</span></div></div>
            <div className="summary-card"><div className="card-top"><span>Despesas</span><span className="round-icon coral"><ArrowUpRight size={17}/></span></div><div className="metric">{money(expenses)}</div><div className="card-foot"><span className="muted">Saídas registradas</span></div></div>
            <div className="summary-card"><div className="card-top"><span>Movimentações</span><span className="round-icon purple"><FileText size={17}/></span></div><div className="metric">{inPeriod.length}</div><div className="card-foot"><span className="muted">{period === ALL ? "Lançamentos no histórico" : "Lançamentos no mês"}</span></div></div>
          </div>

          {loaded && !loadError && transactions.length > 0 && (
            <EvolutionChart
              transactions={transactions}
              endMonth={chartEnd}
              selectedMonth={period === ALL ? null : period}
              onSelectMonth={m => changePeriod(m)}
            />
          )}

          <div className="section-grid">
            <div className="panel transactions-panel">
              <div className="panel-heading">
                <div><h2>Movimentações{accountFilter && <> · {accountFilterName}</>}{categoryFilter && <> · {filterName}</>}</h2><p>{searchPeriod ? (searchPeriodText ? <>Entradas e saídas de {searchPeriodText}, pelo período da busca.</> : "Os períodos da busca não têm nenhum dia em comum.") : period === ALL ? "Todas as suas entradas e saídas." : `Entradas e saídas de ${monthLabel(period).toLowerCase()}.`}</p></div>
                <div className="panel-actions">
                  {loaded && !loadError && (selecting
                    ? <button type="button" className="text-button" onClick={stopSelecting}>Cancelar seleção</button>
                    : visibleTx.length > 0 && <button type="button" className="text-button" onClick={() => setSelecting(true)}><ListChecks size={13} className="inline-icon"/> Selecionar</button>)}
                  {visible.length > 8 && <button type="button" className="text-button" onClick={() => setShowAll(v => !v)}>{showAll ? "Ver menos" : `Ver todas (${visible.length})`}</button>}
                </div>
              </div>
              <div className="table-tools">
                {accountFilter && <button type="button" className="chip chip-active" onClick={() => changeAccountFilter(null)} aria-label={`Remover filtro ${accountFilterName}`}>{accountFilterName} <X size={12}/></button>}
                {categoryFilter && <button type="button" className="chip chip-active" onClick={() => changeCategoryFilter(null)} aria-label={`Remover filtro ${filterName}`}>{filterName} <X size={12}/></button>}
                <div className="search-box"><Search size={16}/><input placeholder="Buscar: nome, categoria, conta, > 100, 15/11..." aria-label="Buscar movimentação" aria-describedby="search-help" value={search} onFocus={() => setSearchFocus(true)} onBlur={() => setSearchFocus(false)} onChange={e => { setSearch(e.target.value); setShowAll(false); }}/>{search && <button type="button" className="search-clear" aria-label="Limpar busca" onClick={() => setSearch("")}><X size={14}/></button>}</div>
                <button type="button" className={`chip${filterCount > 0 ? " chip-active" : ""}`} aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)}
                  aria-label={filterCount > 0 ? `Filtros (${filterCount} ${filterCount === 1 ? "ativo" : "ativos"})` : "Filtros"}>
                  <SlidersHorizontal size={12}/> Filtros{filterCount > 0 && <span className="chip-count" aria-hidden="true">{filterCount}</span>}
                </button>
                <button type="button" className="chip" onClick={() => setImporting(true)} disabled={!loaded || !!loadError}
                  title="Importar extrato do banco (OFX ou CSV)"><FileUp size={12}/> Importar</button>
                <button type="button" className="chip" onClick={() => setRulesOpen(true)} disabled={!loaded || !!loadError}
                  title="Regras que escolhem a categoria dos extratos importados" aria-label={`Regras de importação (${importRules.length})`}>
                  <WandSparkles size={12}/> Regras{importRules.length > 0 && <span className="chip-count" aria-hidden="true">{importRules.length}</span>}
                </button>
                <button type="button" className="chip" onClick={exportCsv} disabled={!loaded || visible.length === 0}
                  title="Baixar a lista em planilha (abre no Excel)" aria-label={`Exportar ${visible.length} ${visible.length === 1 ? "movimentação" : "movimentações"} em CSV`}><Download size={12}/> CSV</button>
                {trash.length > 0 && (
                  <button type="button" className="chip" onClick={() => setTrashOpen(true)} title="Lançamentos excluídos nos últimos 30 dias"
                    aria-label={`Lixeira (${trash.length} ${trash.length === 1 ? "item" : "itens"})`}>
                    <Trash2 size={12}/> Lixeira<span className="chip-count" aria-hidden="true">{trash.length}</span>
                  </button>
                )}
              </div>
              {(savedSearches.length > 0 || currentSearch) && (
                <div className="saved-searches" role="group" aria-label="Buscas salvas">
                  {savedSearches.map((x, i) => renaming?.id === x.id ? (
                    <form key={x.id} className="saved-chip saved-rename" onSubmit={e => { e.preventDefault(); finishRename(true); }}>
                      <input autoFocus aria-label={`Nome do atalho ${x.query}`} value={renaming.value} maxLength={MAX_SEARCH_NAME} placeholder={x.query}
                        size={Math.max(8, Math.min(renaming.value.length || x.query.length, 22))}
                        onChange={e => setRenaming({ id: x.id, value: e.target.value })}
                        onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setRenaming(null); } }}
                        onBlur={() => finishRename(true)} />
                    </form>
                  ) : (
                    <span key={x.id} className={`saved-chip${x.query === currentSearch ? " active" : ""}`}>
                      <button type="button" aria-pressed={x.query === currentSearch} title={x.name ? `Busca: ${x.query}` : undefined}
                        onClick={() => { setSearch(x.query === currentSearch ? "" : x.query); setShowAll(false); setSearchError(""); setSearchInfo(""); }}>
                        {x.isDefault && <Pin size={11} className="saved-pin" aria-hidden="true" />}{x.name ?? x.query}</button>
                      {x.query === currentSearch && (
                        <>
                          {savedSearches.length > 1 && (
                            <>
                              <button type="button" className="saved-chip-x saved-chip-edit" aria-label={`Mover o atalho ${x.name ?? x.query} para a esquerda`} title="Mover para a esquerda"
                                disabled={i === 0} onClick={() => moveSavedSearch(x, -1)}><ChevronLeft size={12}/></button>
                              <button type="button" className="saved-chip-x saved-chip-edit" aria-label={`Mover o atalho ${x.name ?? x.query} para a direita`} title="Mover para a direita"
                                disabled={i === savedSearches.length - 1} onClick={() => moveSavedSearch(x, 1)}><ChevronRight size={12}/></button>
                            </>
                          )}
                          <button type="button" className={`saved-chip-x saved-chip-edit${x.isDefault ? " saved-chip-on" : ""}`} aria-pressed={x.isDefault}
                            aria-label={`Abrir a lista com o atalho ${x.name ?? x.query}`} title={x.isDefault ? "A lista abre com este atalho (toque para desfazer)" : "Abrir a lista com este atalho"}
                            onClick={() => toggleDefaultSearch(x)}><Pin size={11}/></button>
                          <button type="button" className="saved-chip-x saved-chip-edit" aria-label={`Renomear o atalho ${x.name ?? x.query}`} title="Dar um nome"
                            onClick={() => { setSearchError(""); setRenaming({ id: x.id, value: x.name ?? x.query }); }}><Pencil size={11}/></button>
                        </>
                      )}
                      <button type="button" className="saved-chip-x" aria-label={`Apagar a busca salva ${x.name ?? x.query}`} onClick={() => deleteSavedSearch(x)}><X size={11}/></button>
                    </span>
                  ))}
                  {currentSearch && !savedCurrent && (
                    <button type="button" className="text-button save-search" onClick={saveCurrentSearch}
                      disabled={savedSearches.length >= MAX_SAVED_SEARCHES} title={savedSearches.length >= MAX_SAVED_SEARCHES ? "Apague uma busca salva para salvar outra" : undefined}>
                      <Star size={12}/> Salvar esta busca
                    </button>
                  )}
                  {searchError && <span className="form-error saved-error" role="alert">{searchError}</span>}
                  {searchInfo && !searchError && <span className="saved-info" role="status">{searchInfo}</span>}
                </div>
              )}
              {parsedSearch.labels.length > 0 ? (
                <p id="search-help" className="search-help" aria-live="polite"><span>Buscando:</span>{parsedSearch.labels.map(l => <span key={l} className="search-tag">{l}</span>)}</p>
              ) : searchFocus && !search ? (
                <p id="search-help" className="search-help">Dica: busque por nome, categoria ou conta, ou use <b>&gt; 100</b>, <b>100-200</b>, <b>15/11</b>, <b>novembro</b>, <b>este mês</b>, <b>últimos 30 dias</b> ou <b>saídas</b>.</p>
              ) : null}
              {showFilters && <ListFiltersPanel value={filters} onChange={changeFilters}
                minDate={period === ALL ? undefined : `${period}-01`} maxDate={period === ALL ? undefined : monthEnd(period)} />}
              {loaded && listFiltered && visible.length > 0 && (
                <p className="list-summary" role="status">
                  <span><b>{visible.length}</b> {visible.length === 1 ? "movimentação" : "movimentações"}</span>
                  {listIncome > 0 && <span>Entradas <b>{money(listIncome)}</b></span>}
                  {listExpense > 0 && <span>Saídas <b>{money(listExpense)}</b></span>}
                  {canSummarize && (
                    <button type="button" className="text-button list-cats-toggle" aria-expanded={catSummary} aria-controls="list-cats"
                      onClick={() => setCatSummary(v => !v)}><ChartPie size={12} aria-hidden="true"/> {catSummary ? "Esconder categorias" : "Por categoria"}</button>
                  )}
                </p>
              )}
              {loaded && listFiltered && visible.length > 0 && canSummarize && catSummary && (
                <div id="list-cats" className="list-cats">
                  {compare && <p className="list-cats-compare">Comparado com <b>{compare.label}</b>, com a mesma busca e filtros.</p>}
                  {([["expense", "Saídas", listTotals.expense], ["income", "Entradas", listTotals.income]] as const).map(([kind, label, rows]) => rows.length > 0 && (
                    <section key={kind} className={`list-cats-group ${kind}`} aria-label={`${label} por categoria`}>
                      <h3>{label} por categoria</h3>
                      <ul>
                        {rows.map(r => {
                          const pctText = r.share >= 0.995 ? "100%" : r.share < 0.01 ? "<1%" : `${Math.round(r.share * 100)}%`;
                          const on = categoryFilter === r.categoryId;
                          const before = compare ? compare.byKey.get(r.categoryId) ?? 0 : null;
                          const diff = before === null ? 0 : Math.round((r.amount - before) * 100) / 100;
                          // Para saídas, gastar mais é o lado ruim; para entradas, o contrário.
                          const tone = before === null || diff === 0 ? "same" : (diff > 0) === (kind === "expense") ? "worse" : "better";
                          const deltaText = before === null ? ""
                            : before === 0 ? "nada nessa categoria antes"
                            : diff === 0 ? "igual ao período anterior"
                            : `${money(Math.abs(diff))} a ${diff > 0 ? "mais" : "menos"} (antes ${money(before)})`;
                          return (
                            <li key={r.categoryId}>
                              <button type="button" className={`list-cat-row${on ? " on" : ""}`} aria-pressed={on}
                                aria-label={`${nameOf(r.categoryId)}: ${money(r.amount)}, ${pctText} das ${label.toLowerCase()}, ${r.count} ${r.count === 1 ? "lançamento" : "lançamentos"}${deltaText ? `; ${deltaText}` : ""}`}
                                title={on ? "Ver todas as categorias de novo" : "Ver só os lançamentos desta categoria"}
                                onClick={() => changeCategoryFilter(on ? null : r.categoryId)}>
                                <span className="list-cat-name">{nameOf(r.categoryId)}</span>
                                <span className="list-cat-count">{r.count}×</span>
                                <b>{money(r.amount)}</b>
                                <span className="list-cat-pct">{pctText}</span>
                                <span className="list-cat-track" aria-hidden="true"><span className="list-cat-fill" style={{ width: `${Math.max(r.share * 100, 1)}%` }}/></span>
                                {deltaText && (
                                  <span className={`list-cat-delta ${tone}`} aria-hidden="true">
                                    {tone === "same" ? <Minus size={11}/> : diff > 0 ? <ArrowUp size={11}/> : <ArrowDown size={11}/>} {deltaText}
                                  </span>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      {compare && (() => {
                        // Categorias que tinham valor antes e agora não aparecem.
                        const gone = compare.totals[kind].filter(p => !rows.some(r => r.categoryId === p.categoryId));
                        return gone.length > 0 && (
                          <p className="list-cats-gone">Nada agora em: {gone.map(g => `${nameOf(g.categoryId)} (antes ${money(g.amount)})`).join(" · ")}</p>
                        );
                      })()}
                    </section>
                  ))}
                  <p className="list-cats-note">{categoryFilter ? "Toque na categoria de novo para voltar a ver todas." : "Toque numa categoria para ver só os lançamentos dela."}</p>
                </div>
              )}
              {ruleOffer && !selecting && (
                <RuleOffer key={`${ruleOffer.categoryId}-${ruleOffer.suggestions.map(x => x.pattern).join("|")}`} offer={ruleOffer}
                  rules={importRules} transactions={transactions} nameOf={nameOf}
                  onCreate={saveImportRule} onApply={applyRuleToOld} onClose={() => setRuleOffer(null)} />
              )}
              {selecting && (() => {
                const chosen = transactions.filter(t => selected.has(t.id));
                const out = chosen.filter(t => t.kind === "expense").reduce((sum, t) => sum + t.amount, 0);
                const inc = chosen.filter(t => t.kind === "income").reduce((sum, t) => sum + t.amount, 0);
                const visibleIds = visibleTx.map(i => (i.type === "tx" ? i.t.id : ""));
                const allOn = visibleIds.length > 0 && visibleIds.every(id => selected.has(id));
                return (
                  <div className="select-bar" role="region" aria-label="Lançamentos selecionados">
                    <span className="select-count" role="status">
                      <b>{chosen.length}</b> {chosen.length === 1 ? "selecionado" : "selecionados"}
                      {out > 0 && <> · saídas {money(out)}</>}{inc > 0 && <> · entradas {money(inc)}</>}
                    </span>
                    <button type="button" className="chip" onClick={() => {
                      const next = new Set(selected);
                      for (const item of visibleTx) if (item.type === "tx") { if (allOn) next.delete(item.t.id); else next.add(item.t.id); }
                      // Compra dividida: todas as partes juntas.
                      for (const t of transactions) if (t.split && transactions.some(x => x.split === t.split && next.has(x.id))) { if (allOn) next.delete(t.id); else next.add(t.id); }
                      setSelected(next);
                    }}>{allOn ? "Desmarcar todos" : `Marcar todos (${visibleTx.length})`}</button>
                    {(() => {
                      const kinds = new Set(chosen.filter(t => !t.split).map(t => t.kind));
                      const kind = kinds.size === 1 ? [...kinds][0] : null;
                      const why = chosen.length === 0 ? "Marque algum lançamento" : kinds.size > 1 ? "Para mudar a categoria, marque só entradas ou só saídas"
                        : kinds.size === 0 ? "Compras divididas mudam a categoria pela própria compra" : undefined;
                      return (
                        <select className="chip select-pick" aria-label="Mudar a categoria dos selecionados" value="" disabled={!kind} title={why}
                          onChange={e => { if (e.target.value) changeSelectedCategory(e.target.value); }}>
                          <option value="">Mudar categoria…</option>
                          {kind && sortCategories(categories.filter(c => c.kind === kind)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      );
                    })()}
                    {accounts.length > 0 && (
                      <select className="chip select-pick" aria-label="Mudar a conta dos selecionados" value="" disabled={chosen.length === 0}
                        onChange={e => { if (e.target.value) changeSelectedAccount(e.target.value === "none" ? null : e.target.value); }}>
                        <option value="">Mudar conta…</option>
                        {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                        <option value="none">Sem conta</option>
                      </select>
                    )}
                    <button type="button" className="chip select-delete" disabled={chosen.length === 0} onClick={deleteSelected}>
                      <Trash2 size={12}/> Excluir{chosen.length > 0 && ` (${chosen.length})`}
                    </button>
                    {selectError && <span className="form-error select-error" role="alert">{selectError}</span>}
                  </div>
                );
              })()}
              <div className="transaction-list">
                {!loaded ? <div className="empty">Carregando...</div>
                  : visible.length === 0 ? <div className="empty">{emptyMessage}{term && period !== ALL && !searchPeriod && (
                    <> <button type="button" className="link-button" onClick={() => changePeriod(ALL)}>Buscar em todo o período</button></>
                  )}</div>
                  : listed.map(item => {
                    if (item.type === "tr") {
                      const tr = item.tr;
                      const sign = accountFilter ? (tr.fromId === accountFilter ? "−" : "+") : "";
                      return (
                        <button type="button" className="transaction-row" key={tr.id} onClick={() => setTransferForm(tr)} title={selecting ? "Transferências não entram na seleção" : "Editar ou excluir"} disabled={selecting}>
                          <div className="transaction-symbol transfer"><ArrowLeftRight size={17}/></div>
                          <div className="transaction-info"><b>{tr.note || "Transferência"}</b><span>{accountLabel(tr.fromId)} → {accountLabel(tr.toId)} · {new Date(`${tr.date}T12:00:00`).toLocaleDateString("pt-BR")}</span></div>
                          <strong className="amount-transfer">{sign && `${sign} `}{money(tr.amount)}</strong>
                        </button>
                      );
                    }
                    const t = item.t;
                    return (
                    <button type="button" className={`transaction-row${selecting && selected.has(t.id) ? " row-selected" : ""}`} key={t.id}
                      onClick={() => (selecting ? toggleSelected(t) : setForm(t))} title={selecting ? undefined : "Editar ou excluir"}
                      {...(selecting ? { role: "checkbox", "aria-checked": selected.has(t.id) } : {})}>
                      {selecting && <span className="row-check" aria-hidden="true">{selected.has(t.id) && <Check size={12}/>}</span>}
                      <div className={`transaction-symbol ${t.kind}`}>{t.kind === "income" ? <ArrowDownLeft size={18}/> : <ArrowUpRight size={18}/>}</div>
                      <div className="transaction-info"><b>{t.title}{t.installment && <span className="row-installment"> {t.installment.number}/{t.installment.total}</span>}{t.split && <Split size={11} className="row-split" aria-label="Parte de uma compra dividida" />}{t.receipt && <Paperclip size={11} className="row-receipt" aria-label="Com comprovante" />}</b><span>{t.recurringId && <Repeat size={10} className="row-repeat" aria-label="Recorrente" />}{nameOf(t.categoryId)}{t.accountId && accountNames.has(t.accountId) && <> · {accountNames.get(t.accountId)}</>} · {new Date(`${t.date}T12:00:00`).toLocaleDateString("pt-BR")}</span></div>
                      <strong className={t.kind === "income" ? "amount-in" : "amount-out"}>{t.kind === "income" ? "+" : "−"} {money(t.amount)}</strong>
                    </button>
                    );
                  })}
              </div>
            </div>
            <div className="side-stack">
            {loaded && !loadError && <AccountsPanel accounts={accounts} balances={balances} statements={statements} unassigned={accounts.length ? unassigned : 0} selected={accountFilter} onSelect={changeAccountFilter} onManage={() => setAccountManager(true)} onTransfer={() => { setPayPrefill(null); setTransferForm("new"); }}
              onPay={(card, amount) => { setPayPrefill({ toId: card.id, amount, note: `Fatura ${card.name}` }); setTransferForm("new"); }} />}
            {loaded && !loadError && now && <WeekPanel items={transactions} today={todayLocal()} nameOf={nameOf}
              limit={weeklyLimit} limitHistory={limitHistory}
              categories={sortCategories(categories.filter(c => c.kind === "expense")).map(c => ({ id: c.id, name: c.name, weeklyLimit: c.weeklyLimit }))}
              onSaveCategoryLimit={async (id, amount) => { await updateCategory(id, { weeklyLimit: amount }); }}
              onSaveLimit={async amount => {
                const saved = await store.saveWeeklyLimit(amount);
                setWeeklyLimit(saved);
                // O banco registra a mudança na semana atual; aqui fica igual sem recarregar.
                setLimitHistory(prev => recordLimit(prev, todayLocal(), saved));
              }} />}
            {loaded && !loadError && <GoalsPanel goals={goals} savedBy={savedBy} month={currentMonth()} onOpen={g => setOpenGoalId(g.id)} onCreate={() => setGoalForm("new")} />}
            {now && <UpcomingPanel rules={recurring} names={categoryNames} today={todayLocal()} onManage={() => setRulesManager({ focusId: null })} />}
            <BudgetPanel
              categories={categories}
              transactions={inPeriod}
              isMonth={period !== ALL}
              periodLabel={period === ALL ? "Todo o período" : monthLabel(period)}
              daysLeft={daysLeft}
              selected={categoryFilter}
              onSelect={changeCategoryFilter}
              onManage={id => setManager({ limitFor: id ?? null })}
            />
            <CategoryBreakdown
              items={inPeriod}
              previousItems={inPreviousMonth}
              previousLabel={previousMonth ? monthName(previousMonth) : ""}
              periodLabel={period === ALL ? "Todo o período" : monthLabel(period)}
              names={categoryNames}
              selected={categoryFilter}
              onSelect={changeCategoryFilter}
              onManage={() => setManager({ limitFor: null })}
            />
            </div>
          </div>
          <footer>© 2026 PoupaBem · Sua vida financeira mais leve.</footer>
        </div>
      </section>

      {/* Navegação de baixo no celular (o menu lateral some em telas pequenas). */}
      <nav className="bottom-nav" aria-label="Navegação">
        <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><HomeIcon size={20}/><span>Início</span></button>
        <button type="button" onClick={() => setAccountManager(true)}><Landmark size={20}/><span>Contas</span></button>
        <button type="button" className="bottom-nav-add" onClick={() => setForm("new")} disabled={!loaded || !!loadError} aria-label="Nova movimentação"><Plus size={24}/></button>
        <button type="button" onClick={() => setRulesManager({ focusId: null })}><Repeat size={20}/><span>Recorrentes</span></button>
        <button type="button" onClick={() => setManager({ limitFor: null })}><Tags size={20}/><span>Categorias</span></button>
      </nav>

      {report && <AnnualReport transactions={transactions} categories={categories} onClose={() => setReport(false)} />}
      {(importing || rulesOpen) && <ImportModal accounts={accounts} categories={categories} transactions={transactions} defaultAccountId={accountFilter}
        rules={importRules} onSaveRule={saveImportRule} onDeleteRule={deleteImportRule} onRecategorize={recategorize} rulesOnly={rulesOpen}
        onImport={importTransactions} onClose={() => { setImporting(false); setRulesOpen(false); }} />}
      {undo && <UndoToast key={undo.key} message={undo.message} seconds={7}
        onUndo={async () => {
          if (undo.batch) await restoreBatch(undo.batch);
          else { await undo.revert?.(); setUndo(null); }
        }} onDismiss={() => setUndo(null)} />}
      {trashOpen && <TrashModal trash={trash} nameOf={nameOf} onRestore={restoreBatch} onPurge={purgeTrash} onClose={() => setTrashOpen(false)} />}
      {notifications && <NotificationsModal supabase={supabase} onClose={() => setNotifications(false)}
        preview={loaded && !loadError ? { items: transactions, limit: weeklyLimit, limitHistory,
          categories: categories.filter(c => c.kind === "expense").map(c => ({ id: c.id, name: c.name, weeklyLimit: c.weeklyLimit })) } : null} />}
      {form && (
        <TransactionModal
          key={typeof form === "string" ? form : form.id}
          editing={typeof form === "string" ? null : form}
          initialRepeat={form === "new-recurring"}
          rule={typeof form === "string" || !form.recurringId ? null : recurring.find(r => r.id === form.recurringId) ?? null}
          onOpenRecurring={() => { if (typeof form !== "string" && form.recurringId) { setRulesManager({ focusId: form.recurringId }); setForm(null); } }}
          onSaveRecurring={saveRecurring}
          onSaveInstallments={saveInstallments}
          onDeleteInstallments={deleteInstallments}
          splitGroup={typeof form !== "string" && form.split ? transactions.filter(t => t.split === form.split) : null}
          onSaveSplit={saveSplit}
          onDeleteSplit={deleteSplit}
          accounts={accounts}
          defaultAccountId={defaultAccountId}
          categories={categories}
          defaultDate={newTransactionDate}
          onSave={saveTransaction}
          onDelete={deleteTransaction}
          receipts={receipts}
          onCreateCategory={createCategory}
          history={transactions}
          rules={importRules}
          onClose={() => setForm(null)}
        />
      )}
      {manager && (
        <CategoryManager
          categories={categories}
          transactions={transactions}
          recurring={recurring}
          initialLimitFor={manager.limitFor}
          onCreate={createCategory}
          onUpdate={updateCategory}
          onDelete={deleteCategory}
          onClose={() => setManager(null)}
        />
      )}
      {openGoal && !goalForm && (
        <GoalDetail
          key={openGoal.id}
          goal={openGoal}
          entries={goalEntries.filter(e => e.goalId === openGoal.id)}
          month={currentMonth()}
          onAdd={(amount, date) => addGoalEntry(openGoal.id, amount, date)}
          onDeleteEntry={deleteGoalEntry}
          onEdit={() => setGoalForm(openGoal)}
          onClose={() => setOpenGoalId(null)}
        />
      )}
      {goalForm && (
        <GoalForm
          key={goalForm === "new" ? "new" : goalForm.id}
          editing={goalForm === "new" ? null : goalForm}
          onSave={saveGoal}
          onDelete={deleteGoal}
          onClose={() => setGoalForm(null)}
        />
      )}
      {transferForm && (
        <TransferModal
          key={transferForm === "new" ? `new-${payPrefill?.toId ?? ""}` : transferForm.id}
          editing={transferForm === "new" ? null : transferForm}
          prefill={transferForm === "new" ? payPrefill : null}
          accounts={accounts}
          defaultFromId={defaultAccountId}
          defaultDate={payPrefill ? todayLocal() : newTransactionDate}
          onSave={saveTransfer}
          onDelete={deleteTransfer}
          onClose={() => setTransferForm(null)}
        />
      )}
      {accountManager && (
        <AccountManager
          accounts={accounts}
          balances={balances}
          usage={accountUsage}
          onCreate={createAccount}
          onUpdate={updateAccount}
          onDelete={deleteAccount}
          onClose={() => setAccountManager(false)}
        />
      )}
      {rulesManager && (
        <RecurringManager
          rules={recurring}
          categories={categories}
          accounts={accounts}
          focusId={rulesManager.focusId}
          onUpdate={updateRecurring}
          onDelete={deleteRecurring}
          onCreate={() => { setRulesManager(null); setForm("new-recurring"); }}
          onClose={() => setRulesManager(null)}
        />
      )}
    </main>
  );
}

