"use client";

import { useEffect, useState } from "react";
import { BellOff, BellRing, CircleCheck, Share, X } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { disablePush, enablePush, pushState, PushError, sendTestPush, type PushState } from "@/lib/push";

const messageOf = (e: unknown) => (e instanceof PushError ? e.message : "Não foi possível concluir agora. Tente novamente.");

/** Ativar as notificações (resumo do mês e avisos de orçamento) neste aparelho. */
export default function NotificationsModal({ supabase, onClose }: { supabase: SupabaseClient | null; onClose: () => void }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState<"" | "on" | "off" | "test">("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  useEffect(() => { pushState().then(setState).catch(() => setState("unsupported")); }, []);

  async function run(kind: "on" | "off" | "test", action: () => Promise<void>, done: string) {
    setBusy(kind);
    setError("");
    setInfo("");
    try {
      await action();
      setInfo(done);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy("");
      setState(await pushState().catch(() => null));
    }
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="nt-title">
        <div className="modal-head">
          <div><span className="eyebrow">NOTIFICAÇÕES</span><h2 id="nt-title">Resumo e avisos</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>

        <ul className="nt-lead nt-list">
          <li><b>Resumo do mês:</b> todo dia 1º, por volta das 9h, como foi o mês que acabou.</li>
          <li><b>Orçamento:</b> quando uma categoria com limite chega a 80% e a 100% do mês.</li>
          <li><b>Contas a vencer:</b> 2 dias antes da fatura do cartão e das despesas que repetem todo mês.</li>
        </ul>
        <div className="nt-example" aria-label="Exemplo de notificação do resumo">
          <span className="brand-mark nt-icon" aria-hidden="true">P</span>
          <span><b>Resumo de novembro</b><small>Você gastou R$ 2.340,00 (12% a menos que outubro) e recebeu R$ 4.800,00. Sobrou R$ 2.460,00.</small></span>
        </div>
        <div className="nt-example" aria-label="Exemplo de aviso de orçamento">
          <span className="brand-mark nt-icon" aria-hidden="true">P</span>
          <span><b>Alimentação: 85% do limite</b><small>Você já gastou R$ 850,00 de R$ 1.000,00 em dezembro. Restam R$ 150,00.</small></span>
        </div>
        <div className="nt-example" aria-label="Exemplo de aviso de conta a vencer">
          <span className="brand-mark nt-icon" aria-hidden="true">P</span>
          <span><b>2 contas vencem em 2 dias</b><small>Dia 10/12 (quinta): Aluguel R$ 1.500,00 e Fatura do Nubank R$ 820,00. Total R$ 2.320,00.</small></span>
        </div>

        {!supabase ? (
          <p className="form-info">As notificações funcionam com uma conta online. No modo demonstração, os dados ficam só neste navegador.</p>
        ) : state === null ? (
          <p className="nt-status">Verificando este aparelho...</p>
        ) : state === "ios-install" ? (
          <p className="form-info"><Share size={13} className="inline-icon" /> No iPhone, primeiro instale o app: no Safari, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>. Depois abra o PoupaBem pela tela de início e ative aqui.</p>
        ) : state === "unsupported" ? (
          <p className="form-info">Este navegador não recebe notificações. Tente pelo Chrome no Android ou pelo app instalado no iPhone.</p>
        ) : state === "denied" ? (
          <p className="form-error">As notificações estão bloqueadas para o PoupaBem neste aparelho. Libere nas configurações do navegador (permissões do site) e volte aqui.</p>
        ) : state === "on" ? (
          <>
            <p className="nt-status on"><CircleCheck size={15} /> Ativado neste aparelho</p>
            <button type="button" className="primary-button submit-button" disabled={!!busy}
              onClick={() => run("test", () => sendTestPush(supabase), "Enviado! A notificação deve chegar em alguns segundos.")}>
              <BellRing size={16} /> {busy === "test" ? "Enviando..." : "Enviar um teste agora"}
            </button>
            <button type="button" className="danger-button" disabled={!!busy}
              onClick={() => run("off", () => disablePush(supabase), "Notificações desativadas neste aparelho.")}>
              <BellOff size={15} /> {busy === "off" ? "Desativando..." : "Desativar neste aparelho"}
            </button>
          </>
        ) : (
          <button type="button" className="primary-button submit-button" disabled={!!busy}
            onClick={() => run("on", () => enablePush(supabase), "Pronto! Você vai receber o resumo do mês, os avisos de orçamento e as contas a vencer.")}>
            <BellRing size={16} /> {busy === "on" ? "Ativando..." : "Ativar notificações"}
          </button>
        )}

        {error && <p className="form-error nt-msg" role="alert">{error}</p>}
        {info && <p className="form-info nt-msg" role="status">{info}</p>}
        {supabase && state !== null && <p className="form-note">Vale para este aparelho. Ative em cada celular ou computador onde quiser receber.</p>}
      </div>
    </div>
  );
}
