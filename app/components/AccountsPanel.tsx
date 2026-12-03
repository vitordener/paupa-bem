"use client";

import { ArrowLeftRight, CircleCheck, CreditCard, Landmark, OctagonAlert, Plus, Settings2, TriangleAlert } from "lucide-react";
import { money, type Account, type CardStatement } from "@/lib/finance";

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Saldo de cada conta e a fatura de cada cartão. Tocar numa conta filtra a lista de movimentações. */
export default function AccountsPanel({
  accounts, balances, statements, unassigned, selected, onSelect, onManage, onTransfer, onPay,
}: {
  accounts: Account[];
  balances: Map<string, number>;
  /** Situação de cada cartão (por id). */
  statements: Map<string, CardStatement>;
  /** Quantos lançamentos estão sem conta. */
  unassigned: number;
  selected: string | null;
  onSelect: (accountId: string | null) => void;
  onManage: () => void;
  /** Abre a janela de transferência (só com 2 contas ou mais). */
  onTransfer: () => void;
  /** Pagar a fatura de um cartão (transferência de uma conta para ele). */
  onPay: (card: Account, amount: number) => void;
}) {
  const plain = accounts.filter(a => a.kind === "account");
  const cards = accounts.filter(a => a.kind === "card");
  const total = accounts.reduce((s, a) => s + (balances.get(a.id) ?? a.opening), 0);

  const row = (a: Account) => {
    const balance = balances.get(a.id) ?? a.opening;
    const isSelected = selected === a.id;
    const isCard = a.kind === "card";
    const st = statements.get(a.id);
    return (
      <li key={a.id} className={isCard ? "card-item" : undefined}>
        <button type="button"
          className={`category-row account-row${isSelected ? " selected" : ""}${selected && !isSelected ? " dimmed" : ""}`}
          aria-pressed={isSelected}
          onClick={() => onSelect(isSelected ? null : a.id)}
          title={isSelected ? "Mostrar todas as contas" : `Ver só os lançamentos de ${a.name}`}>
          <span className={`account-icon${isCard ? " card" : ""}`} aria-hidden="true">{isCard ? <CreditCard size={15} /> : <Landmark size={15} />}</span>
          <span className="category-name">{a.name}{isCard && st && <small className="card-sub">Fatura aberta {money(st.openTotal)} · fecha {ddmm(st.closesOn)}{st.futureTotal > 0 && <> · próximas {money(st.futureTotal)}</>}</small>}</span>
          {isCard ? (
            <span className="account-balance">{st && st.debt > 0 ? <>{money(st.debt)}<small className="card-debt-label">deve</small></> : money(0)}</span>
          ) : (
            <span className={`account-balance${balance < 0 ? " negative-text" : ""}`}>
              {balance < 0 && <TriangleAlert size={12} aria-label="Saldo negativo" />} {money(balance)}
            </span>
          )}
        </button>
        {isCard && st && (
          <div className={`card-due${st.overdue ? " overdue" : st.dueAmount > 0 ? " pending" : " ok"}`}>
            {st.dueAmount > 0 ? (
              <>
                <span>{st.overdue ? <OctagonAlert size={12} /> : <TriangleAlert size={12} />}
                  <b>{money(st.dueAmount)}</b> {st.overdue ? `venceu em ${ddmm(st.dueOn)}` : `a pagar até ${ddmm(st.dueOn)}`}</span>
                {plain.length > 0 && <button type="button" className="chip" aria-label={`Pagar fatura de ${a.name}`} onClick={() => onPay(a, st.dueAmount)}>Pagar</button>}
              </>
            ) : (
              <span><CircleCheck size={12} /> Fatura em dia · próxima vence {ddmm(st.openDueOn)}</span>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="panel accounts-panel">
      <div className="panel-heading">
        <div>
          <h2>Contas</h2>
          <p>{accounts.length === 0 ? "Nubank, carteira, cartão..." : <>Total <b className={`category-total${total < 0 ? " negative-text" : ""}`}>{money(total)}</b>{cards.length > 0 && " já descontando os cartões"}</>}</p>
        </div>
        {accounts.length > 0 && (
          <div className="panel-actions">
            {accounts.length >= 2 && <button type="button" className="chip" onClick={onTransfer}><ArrowLeftRight size={12} /> Transferir</button>}
            <button type="button" className="chip" onClick={onManage}><Settings2 size={12} /> Gerenciar</button>
          </div>
        )}
      </div>

      {accounts.length === 0 ? (
        <div className="budget-empty">
          <p>Cadastre onde seu dinheiro está, como <b>Nubank</b> ou <b>Carteira</b>, e seus <b>cartões de crédito</b>. Depois é só escolher a conta ou o cartão em cada lançamento.</p>
          <button type="button" className="primary-button" onClick={onManage}><Plus size={16} /> Adicionar conta</button>
        </div>
      ) : (
        <>
          {plain.length > 0 && <ul className="category-list account-list">{plain.map(row)}</ul>}
          {cards.length > 0 && (
            <>
              <h3 className="account-group">Cartões de crédito</h3>
              <ul className="category-list account-list">{cards.map(row)}</ul>
            </>
          )}
          {unassigned > 0 && (
            <p className="account-note">{unassigned === 1 ? "1 lançamento está" : `${unassigned} lançamentos estão`} sem conta e não entram nesses saldos.</p>
          )}
        </>
      )}
    </div>
  );
}
