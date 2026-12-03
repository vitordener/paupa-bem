 "use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft, ArrowUpRight, Bell, ChevronLeft, ChevronRight, Trash2, ChevronDown, CircleHelp,
  CreditCard, FileText, LayoutDashboard, LogOut, Plus, Search, Settings,
  Sparkles, Target, TrendingUp, Wallet, X
} from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { authLinkError, hasSupabaseConfig, openedFromRecoveryLink, supabase } from "@/lib/supabase";
import AuthScreen, { NewPasswordScreen } from "@/app/components/AuthScreen";
import CategoryBreakdown from "@/app/components/CategoryBreakdown";

type Transaction = {
  id: string;
  title: string;
  category: string;
  date: string;
  amount: number;
  kind: "income" | "expense";
};

const initialTransactions: Transaction[] = [
  { id: "demo-1", title: "Salário", category: "Renda", date: "2026-12-02", amount: 4800, kind: "income" },
  { id: "demo-2", title: "Supermercado", category: "Alimentação", date: "2026-12-02", amount: 286.4, kind: "expense" },
  { id: "demo-3", title: "Internet", category: "Moradia", date: "2026-12-01", amount: 109.9, kind: "expense" },
  { id: "demo-4", title: "Freelance", category: "Renda extra", date: "2026-11-29", amount: 650, kind: "income" },
];

type TransactionRow = {
  id: string;
  description: string;
  category: string | null;
  date: string;
  amount: number | string;
  type: "income" | "expense";
};

const EXPENSE_CATEGORIES = ["Alimentação", "Moradia", "Transporte", "Saúde", "Lazer", "Compras", "Educação", "Outros"];
const INCOME_CATEGORIES = ["Salário", "Renda extra", "Investimentos", "Vendas", "Outros"];
const categoriesFor = (kind: Transaction["kind"]) => (kind === "expense" ? EXPENSE_CATEGORIES : INCOME_CATEGORIES);

const byDateDesc = (a: Transaction, b: Transaction) => b.date.localeCompare(a.date);
const SELECT_COLUMNS = "id, description, category, date, amount, type";

/** Valor numérico no formato que o campo aceita: 1234.5 → "1.234,50". */
const amountToInput = (value: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Data de hoje no fuso do usuário, no formato AAAA-MM-DD. */
function todayLocal() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Converte o valor digitado em número.
 * Aceita "1.234,56", "1234,56", "1234.56", "1.234" (mil) e "R$ 50".
 * Retorna null quando o valor é inválido.
 */
function parseAmount(raw: string): number | null {
  let s = raw.replace(/R\$/gi, "").replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",")) {
    // Formato brasileiro: ponto separa milhar e vírgula separa centavos.
    s = s.replace(/\./g, "").replace(",", ".");
  } else {
    const parts = s.split(".");
    // "1.234" ou "1.234.567" → pontos são separadores de milhar.
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = parts.join("");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const value = Math.round(Number(s) * 100) / 100;
  return value > 0 ? value : null;
}

const fromRow = (row: TransactionRow): Transaction => ({
  id: row.id,
  title: row.description,
  category: row.category ?? "Outros",
  date: row.date,
  amount: Number(row.amount),
  kind: row.type,
});

/** Busca todos os lançamentos do usuário, em páginas de 1000 (limite por requisição do Supabase). */
async function fetchTransactions(): Promise<Transaction[] | null> {
  if (!supabase) return null;
  const PAGE = 1000;
  const all: Transaction[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("transactions")
      .select(SELECT_COLUMNS)
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1)
      .returns<TransactionRow[]>();
    if (error || !data) return null;
    all.push(...data.map(fromRow));
    if (data.length < PAGE) return all;
  }
}

/** Mês no formato AAAA-MM. "all" = todo o período. */
type Period = string;
const ALL = "all";
const currentMonth = () => todayLocal().slice(0, 7);
function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  const name = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long" });
  return `${name[0].toUpperCase()}${name.slice(1)} de ${y}`;
}
const sumBy = (list: Transaction[], kind: Transaction["kind"]) =>
  list.filter(t => t.kind === kind).reduce((s, t) => s + t.amount, 0);

function greetingFor(date: Date) {
  const h = date.getHours();
  if (h < 5) return "Boa noite";
  if (h < 12) return "Bom dia";
  if (h < 18) return "Boa tarde";
  return "Boa noite";
}

export default function Home() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Alimentação");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [search, setSearch] = useState("");
  const [formError, setFormError] = useState("");
  // Data/hora só é definida no navegador, para o cabeçalho refletir o horário local do usuário.
  const [now, setNow] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  // Sessão de login (só existe no modo Supabase).
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!hasSupabaseConfig);
  // Usuário chegou pelo link "Esqueci minha senha" e precisa definir uma nova.
  const [recovering, setRecovering] = useState(openedFromRecoveryLink);
  const [passwordChanged, setPasswordChanged] = useState(false);
  // Lançamento sendo editado (null = criando um novo).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [period, setPeriod] = useState<Period>(currentMonth);
  // Categoria escolhida no gráfico de gastos (filtra a lista).
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const userId = session?.user.id;
  const userEmail = session?.user.email ?? "";

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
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

  // Carrega os lançamentos: do banco (usuário logado) ou do navegador (modo demonstração).
  useEffect(() => {
    if (!hasSupabaseConfig) {
      let saved: Transaction[] | null = null;
      try { saved = JSON.parse(localStorage.getItem("poupabem-transactions") ?? "null"); } catch { saved = null; }
      setTransactions(saved ?? initialTransactions);
      setLoaded(true);
      return;
    }
    setTransactions([]);
    setLoaded(false);
    setLoadError("");
    if (!userId) return;
    let cancelled = false;
    fetchTransactions().then(remote => {
      if (cancelled) return;
      if (remote) setTransactions(remote);
      else setLoadError("Não foi possível carregar seus lançamentos. Recarregue a página para tentar de novo.");
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (loaded && !hasSupabaseConfig) localStorage.setItem("poupabem-transactions", JSON.stringify(transactions));
  }, [transactions, loaded]);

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
  const visible = inPeriod.filter(t =>
    (!categoryFilter || (t.category === categoryFilter && t.kind === "expense")) &&
    `${t.title} ${t.category}`.toLowerCase().includes(search.toLowerCase()));

  function changePeriod(next: Period) {
    setPeriod(next);
    setShowAll(false);
  }

  function changeCategoryFilter(next: string | null) {
    setCategoryFilter(next);
    setShowAll(false);
  }

  async function saveTransaction(e: React.FormEvent) {
    e.preventDefault();
    const numeric = parseAmount(amount);
    if (!title.trim()) { setFormError("Informe uma descrição."); return; }
    if (numeric === null) { setFormError("Informe um valor válido maior que zero. Ex.: 1.234,56"); return; }
    setFormError("");
    const fields = { title: title.trim(), category, date, amount: numeric, kind };

    if (supabase) {
      setSaving(true);
      const payload = { description: fields.title, category: fields.category, date: fields.date, amount: fields.amount, type: fields.kind };
      const query = editingId
        ? supabase.from("transactions").update(payload).eq("id", editingId)
        : supabase.from("transactions").insert(payload);
      const { data, error } = await query.select(SELECT_COLUMNS).single<TransactionRow>();
      setSaving(false);
      if (error || !data) {
        setFormError("Não foi possível salvar agora. Verifique sua conexão e tente novamente.");
        return;
      }
      const saved = fromRow(data);
      setTransactions(prev => [saved, ...prev.filter(t => t.id !== saved.id)].sort(byDateDesc));
    } else {
      const saved: Transaction = { id: editingId ?? crypto.randomUUID(), ...fields };
      setTransactions(prev => [saved, ...prev.filter(t => t.id !== saved.id)].sort(byDateDesc));
    }
    // Se o lançamento caiu em outro mês, mostra esse mês para a pessoa ver o que salvou.
    if (period !== ALL && !fields.date.startsWith(period)) changePeriod(fields.date.slice(0, 7));
    hideModal();
  }

  async function deleteTransaction() {
    if (!editingId) return;
    const current = transactions.find(t => t.id === editingId);
    if (!window.confirm(`Excluir "${current?.title ?? "este lançamento"}"? Essa ação não pode ser desfeita.`)) return;
    if (supabase) {
      setDeleting(true);
      const { error } = await supabase.from("transactions").delete().eq("id", editingId);
      setDeleting(false);
      if (error) {
        setFormError("Não foi possível excluir agora. Verifique sua conexão e tente novamente.");
        return;
      }
    }
    setTransactions(prev => prev.filter(t => t.id !== editingId));
    hideModal();
  }

  function openNew() {
    setEditingId(null);
    setKind("expense");
    setCategory(EXPENSE_CATEGORIES[0]);
    setTitle("");
    setAmount("");
    setDate(period === ALL || period === currentMonth() ? todayLocal() : `${period}-01`);
    setFormError("");
    setModalOpen(true);
  }

  function openEdit(t: Transaction) {
    setEditingId(t.id);
    setKind(t.kind);
    setCategory(t.category);
    setTitle(t.title);
    setAmount(amountToInput(t.amount));
    setDate(t.date);
    setFormError("");
    setModalOpen(true);
  }

  function hideModal() {
    setModalOpen(false);
    setEditingId(null);
  }

  /** Fechamento pelo usuário (X ou clique fora): ignorado enquanto salva/exclui. */
  function closeModal() {
    if (!saving && !deleting) hideModal();
  }

  function changeKind(next: Transaction["kind"]) {
    setKind(next);
    setCategory(categoriesFor(next)[0]);
  }

  const weekdayLine = now
    ? now.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" }).toUpperCase()
    : " ";
  const greeting = now ? greetingFor(now) : "Olá";

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
  }

  // Categorias do tipo escolhido, mantendo a categoria atual se ela não estiver na lista (dados antigos).
  const categoryOptions = categoriesFor(kind).includes(category) ? categoriesFor(kind) : [category, ...categoriesFor(kind)];
  const listed = showAll ? visible : visible.slice(0, 8);

  if (supabase && !authReady) return <main className="auth-shell"><div className="loading">Carregando...</div></main>;
  if (supabase && session && recovering)
    return <NewPasswordScreen supabase={supabase} onDone={() => { setRecovering(false); setPasswordChanged(true); }} />;
  if (supabase && !session) return <AuthScreen supabase={supabase} initialError={authLinkError} />;

  const initial = (userEmail[0] ?? "V").toUpperCase();

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">P</div><span>poupa<span>bem</span></span></div>
        <div className="workspace-label">MENU PRINCIPAL</div>
        <nav>
          <a className="nav-item active"><LayoutDashboard size={18}/> Visão geral</a>
          <a className="nav-item"><ArrowLeftRightIcon/> Movimentações</a>
          <a className="nav-item"><Wallet size={18}/> Minhas contas</a>
          <a className="nav-item"><CreditCard size={18}/> Cartões</a>
          <a className="nav-item"><Target size={18}/> Metas</a>
          <a className="nav-item"><TrendingUp size={18}/> Relatórios</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card"><div className="help-icon"><CircleHelp size={18}/></div><b>Precisa de ajuda?</b><p>Estamos aqui para deixar sua vida financeira mais simples.</p><button>Central de ajuda</button></div>
          <a className="nav-item"><Settings size={18}/> Configurações</a>
          {supabase && <button type="button" className="nav-item" onClick={signOut}><LogOut size={18}/> Sair</button>}
          <div className="profile"><div className="avatar">{initial}</div><div><b>Minha conta</b><small title={userEmail}>{userEmail || "Modo demonstração"}</small></div><ChevronDown size={16}/></div>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb">Workspace <span>/</span> <b>Visão geral</b></div>
          <div className="top-actions"><button className="icon-button" aria-label="Notificações"><Bell size={18}/></button><div className="top-avatar">{initial}</div>{supabase && <button type="button" className="icon-button mobile-only" aria-label="Sair" onClick={signOut}><LogOut size={17}/></button>}</div>
        </header>
        <div className="content">
          <div className="welcome-row"><div><div className="eyebrow">{weekdayLine}</div><h1>{greeting}! 👋</h1><p>Aqui está o resumo da sua vida financeira.</p></div><button className="primary-button" onClick={openNew}><Plus size={18}/> Nova movimentação</button></div>

          {!hasSupabaseConfig && <div className="notice"><Sparkles size={17}/><span><b>Modo demonstração:</b> seus lançamentos ficam salvos neste navegador. Configure o Supabase para usar um banco de dados online.</span></div>}
          {loadError && <p className="form-error" role="alert">{loadError}</p>}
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

          <div className="section-grid">
            <div className="panel transactions-panel"><div className="panel-heading"><div><h2>Movimentações{categoryFilter && <> · {categoryFilter}</>}</h2><p>{period === ALL ? "Todas as suas entradas e saídas." : `Entradas e saídas de ${monthLabel(period).toLowerCase()}.`}</p></div>{visible.length > 8 && <button type="button" className="text-button" onClick={() => setShowAll(v => !v)}>{showAll ? "Ver menos" : `Ver todas (${visible.length})`}</button>}</div>
              <div className="table-tools">{categoryFilter && <button type="button" className="chip chip-active" onClick={() => changeCategoryFilter(null)} aria-label={`Remover filtro ${categoryFilter}`}>{categoryFilter} <X size={12}/></button>}<div className="search-box"><Search size={16}/><input placeholder="Buscar movimentação..." value={search} onChange={e => setSearch(e.target.value)}/></div></div>
              <div className="transaction-list">{!loaded ? <div className="empty">Carregando...</div> : visible.length === 0 ? <div className="empty">{transactions.length === 0 ? "Nenhuma movimentação ainda. Clique em \u201cNova movimentação\u201d para começar." : search ? "Nenhuma movimentação encontrada." : categoryFilter ? `Nenhuma despesa de ${categoryFilter} neste período.` : "Nenhuma movimentação neste mês."}</div> : listed.map(t => <button type="button" className="transaction-row" key={t.id} onClick={() => openEdit(t)} title="Editar ou excluir"><div className={`transaction-symbol ${t.kind}`} >{t.kind === "income" ? <ArrowDownLeft size={18}/> : <ArrowUpRight size={18}/>}</div><div className="transaction-info"><b>{t.title}</b><span>{t.category} · {new Date(`${t.date}T12:00:00`).toLocaleDateString("pt-BR")}</span></div><strong className={t.kind === "income" ? "amount-in" : "amount-out"}>{t.kind === "income" ? "+" : "−"} {money(t.amount)}</strong></button>)}</div>
            </div>
            <CategoryBreakdown
              items={inPeriod}
              previousItems={inPreviousMonth}
              previousLabel={previousMonth ? monthLabel(previousMonth).split(" de ")[0].toLowerCase() : ""}
              periodLabel={period === ALL ? "Todo o período" : monthLabel(period)}
              selected={categoryFilter}
              onSelect={changeCategoryFilter}
            />
          </div>
          <footer>© 2026 PoupaBem · Sua vida financeira mais leve.</footer>
        </div>
      </section>

      {modalOpen && <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) closeModal(); }}><form className="modal" onSubmit={saveTransaction}><div className="modal-head"><div><span className="eyebrow">{editingId ? "EDITAR LANÇAMENTO" : "NOVO LANÇAMENTO"}</span><h2>{editingId ? "Editar movimentação" : "Adicionar movimentação"}</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={closeModal}><X size={18}/></button></div><div className="segmented"><button type="button" className={kind === "expense" ? "selected expense-tab" : ""} onClick={() => changeKind("expense")}>Despesa</button><button type="button" className={kind === "income" ? "selected income-tab" : ""} onClick={() => changeKind("income")}>Receita</button></div><label>Descrição<input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Ex.: Supermercado"/></label><label>Valor (R$)<input required inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setFormError(""); }} placeholder="0,00"/></label><div className="form-two"><label>Categoria<select value={category} onChange={e => setCategory(e.target.value)}>{categoryOptions.map(c => <option key={c}>{c}</option>)}</select></label><label>Data<input type="date" required value={date} onChange={e => setDate(e.target.value)}/></label></div>{formError && <p className="form-error" role="alert">{formError}</p>}<button className="primary-button submit-button" type="submit" disabled={saving || deleting}>{saving ? "Salvando..." : editingId ? "Salvar alterações" : "Salvar movimentação"}</button>{editingId ? <button type="button" className="danger-button" onClick={deleteTransaction} disabled={saving || deleting}><Trash2 size={15}/> {deleting ? "Excluindo..." : "Excluir lançamento"}</button> : <p className="form-note">Depois de salvar, toque no lançamento para editar ou excluir.</p>}</form></div>}
    </main>
  );
}

function ArrowLeftRightIcon() {
  return <span className="arrows-icon">↔</span>;
}
