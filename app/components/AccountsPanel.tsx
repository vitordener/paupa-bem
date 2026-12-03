"use client";

import { ArrowLeftRight, Landmark, Plus, Settings2, TriangleAlert } from "lucide-react";
import { money, type Account } from "@/lib/finance";

/** Saldo de cada conta/carteira. Tocar numa conta filtra a lista de movimentações. */
export default function AccountsPanel({
  accounts, balances, unassigned, selected, onSelect, onManage, onTransfer,
}: {
  /** Abre a janela de transferência (só com 2 contas ou mais). */
  onTransfer: () => void;
  accounts: Account[];
  balances: Map<string, number>;
  /** Quantos lançamentos estão sem conta. */
  unassigned: number;
  selected: string | null;
  onSelect: (accountId: string | null) => void;
  onManage: () => void;
}) {
  const total = accounts.reduce((s, a) => s + (balances.get(a.id) ?? a.opening), 0);

  return (
    <div className="panel accounts-panel">
      <div className="panel-heading">
        <div>
          <h2>Contas</h2>
          <p>{accounts.length === 0 ? "Nubank, carteira, poupança..." : <>Total <b className={`category-total${total < 0 ? " negative-text" : ""}`}>{money(total)}</b></>}</p>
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
          <p>Cadastre onde seu dinheiro está, como <b>Nubank</b> ou <b>Carteira</b>, e veja o saldo de cada uma. Depois é só escolher a conta em cada lançamento.</p>
          <button type="button" className="primary-button" onClick={onManage}><Plus size={16} /> Adicionar conta</button>
        </div>
      ) : (
        <>
          <ul className="category-list account-list">
            {accounts.map(a => {
              const balance = balances.get(a.id) ?? a.opening;
              const isSelected = selected === a.id;
              return (
                <li key={a.id}>
                  <button type="button"
                    className={`category-row account-row${isSelected ? " selected" : ""}${selected && !isSelected ? " dimmed" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelect(isSelected ? null : a.id)}
                    title={isSelected ? "Mostrar todas as contas" : `Ver só os lançamentos de ${a.name}`}>
                    <span className="account-icon" aria-hidden="true"><Landmark size={15} /></span>
                    <span className="category-name">{a.name}</span>
                    <span className={`account-balance${balance < 0 ? " negative-text" : ""}`}>
                      {balance < 0 && <TriangleAlert size={12} aria-label="Saldo negativo" />} {money(balance)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {unassigned > 0 && (
            <p className="account-note">{unassigned === 1 ? "1 lançamento está" : `${unassigned} lançamentos estão`} sem conta e não entram nesses saldos.</p>
          )}
        </>
      )}
    </div>
  );
}
