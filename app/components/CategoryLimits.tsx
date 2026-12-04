"use client";

import { useMemo, useState } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import { money, parseAmount } from "@/lib/finance";
import { StoreError } from "@/lib/store";
import { limitSuggestion, mondayOf, weekHistory, type WeekItem } from "@/lib/week";
import LimitSuggestionChips from "./LimitSuggestionChips";

export type LimitedCategory = { id: string; name: string; weeklyLimit: number | null };

const asInput = (v: number) => v.toFixed(2).replace(".", ",");

/**
 * Teto da semana por categoria (ex.: Delivery): quanto já saiu nela de segunda até hoje, comparado com o teto.
 * Fica dentro do cartão "Esta semana", abaixo do teto geral.
 */
export default function CategoryLimits({ items, today, categories, onSave }: {
  items: WeekItem[];
  today: string;
  /** Categorias de despesa. */
  categories: LimitedCategory[];
  onSave: (categoryId: string, amount: number | null) => Promise<void>;
}) {
  // null: nada aberto; "new": escolhendo a categoria; id: mudando o teto daquela categoria.
  const [editing, setEditing] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = mondayOf(today);
  const daysLeft = 7 - Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000);
  const spentBy = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of items) {
      if (t.kind !== "expense" || t.date < start || t.date > today) continue;
      map.set(t.categoryId, (map.get(t.categoryId) ?? 0) + t.amount);
    }
    return map;
  }, [items, start, today]);

  const limited = categories
    .filter(c => c.weeklyLimit !== null)
    .map(c => ({ ...c, limit: c.weeklyLimit!, spent: Math.round((spentBy.get(c.id) ?? 0) * 100) / 100 }))
    .sort((a, b) => b.spent / b.limit - a.spent / a.limit || a.name.localeCompare(b.name, "pt-BR"));
  const free = categories.filter(c => c.weeklyLimit === null).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const target = editing === "new" ? categoryId : editing;
  const targetName = categories.find(c => c.id === target)?.name ?? "";
  const suggestion = useMemo(
    () => (target ? limitSuggestion(weekHistory(items.filter(t => t.categoryId === target), today)) : null),
    [items, target, today],
  );

  function open(id: string | "new") {
    const c = categories.find(x => x.id === id);
    setValue(c?.weeklyLimit ? asInput(c.weeklyLimit) : "");
    setCategoryId(id === "new" ? "" : id);
    setError("");
    setEditing(id);
  }
  async function save(remove = false) {
    if (!target) { setError("Escolha a categoria."); return; }
    const amount = remove ? null : parseAmount(value);
    if (!remove && (amount === null || amount <= 0)) { setError("Informe um valor maior que zero. Ex.: 150,00"); return; }
    setBusy(true);
    setError("");
    try {
      await onSave(target, amount);
      setEditing(null);
    } catch (e) {
      setError(e instanceof StoreError ? e.message : "Não foi possível salvar agora. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form className="wk-limit-form wk-cat-form" onSubmit={e => { e.preventDefault(); save(); }} aria-label={editing === "new" ? "Novo teto por categoria" : `Teto da semana de ${targetName}`}>
      {editing === "new" && (
        <label>Categoria
          <select autoFocus aria-label="Categoria" value={categoryId} onChange={e => { setCategoryId(e.target.value); setError(""); }}>
            <option value="">Escolha...</option>
            {free.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      )}
      <label>{editing === "new" ? "Teto da semana (R$)" : `Teto da semana de ${targetName} (R$)`}
        <input autoFocus={editing !== "new"} inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} placeholder="Ex.: 150,00"
          onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setEditing(null); } }} />
      </label>
      {target && <LimitSuggestionChips suggestion={suggestion} value={value} what={` em ${targetName}`} onPick={v => { setValue(v); setError(""); }} />}
      <p className="wk-limit-hint">De segunda a domingo, só os gastos dessa categoria. Com as notificações ativadas, você recebe um aviso ao chegar a 80% e a 100%.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="wk-limit-actions">
        {editing !== "new" && <button type="button" className="text-button wk-limit-remove" disabled={busy} onClick={() => save(true)}>Remover teto</button>}
        <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(null)}>Cancelar</button>
        <button type="submit" className="primary-button" disabled={busy}><Check size={14} /> {busy ? "Salvando..." : "Salvar"}</button>
      </div>
    </form>
  );

  if (!limited.length && !free.length) return null;
  return (
    <div className="wk-cats">
      {limited.length > 0 && (
        <>
          <p className="wk-cats-title">Tetos por categoria</p>
          <ul className="wk-cats-list">
            {limited.map(c => {
              if (editing === c.id) return <li key={c.id}>{form}</li>;
              const used = c.spent / c.limit;
              const status = used > 1 ? "over" : used >= 0.8 ? "warning" : "ok";
              const left = Math.round((c.limit - c.spent) * 100) / 100;
              return (
                <li key={c.id} className={`wk-cat ${status}`}>
                  <div className="wk-cat-head">
                    <b className="wk-cat-name">{c.name}</b>
                    <span className="wk-cat-amount"><b>{money(c.spent)}</b> de {money(c.limit)}</span>
                    <button type="button" className="icon-button wk-cat-edit" aria-label={`Mudar teto da semana de ${c.name}`} title="Mudar teto"
                      onClick={() => open(c.id)}><Pencil size={12} /></button>
                  </div>
                  <span className="wk-limit-track" role="meter" aria-valuemin={0} aria-valuemax={c.limit} aria-valuenow={Math.min(c.spent, c.limit)}
                    aria-label={`Gasto da semana em ${c.name} em relação ao teto`}>
                    <span className="wk-limit-fill" style={{ width: `${Math.min(used, 1) * 100}%` }} />
                  </span>
                  <p className="wk-cat-text">
                    {left < 0 ? <b>Passou {money(-left)} do teto.</b>
                      : left === 0 ? <b>Chegou ao teto.</b>
                      : <>Restam <b>{money(left)}</b> até domingo{daysLeft > 1 ? ` (${daysLeft} dias)` : " (hoje é o último dia)"}.</>}
                    {status === "warning" && " Já usou mais de 80%."}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {editing === "new" ? form : free.length > 0 && (
        <button type="button" className="link-button wk-limit-set" onClick={() => open("new")}><Plus size={13} /> Teto para uma categoria</button>
      )}
    </div>
  );
}
