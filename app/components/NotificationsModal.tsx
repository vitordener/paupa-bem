"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BellOff, BellRing, CalendarCheck, CircleCheck, Share, X } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayLocal } from "@/lib/finance";
import { closedWeeks } from "@/lib/week";
import { weekPreview, type PreviewData } from "@/lib/weekPreview";
import { closedMonths, monthPreview } from "@/lib/monthPreview";
import {
  DEFAULT_PREFS, disablePush, enablePush, getNotificationPrefs, pushState, PushError, saveNotificationPrefs, sendMonthlyPreview, sendTestPush, sendWeeklyPreview,
  type NotificationPrefs, type PushState,
} from "@/lib/push";

const messageOf = (e: unknown) => (e instanceof PushError ? e.message : "Não foi possível concluir agora. Tente novamente.");
const daysText = (d: number) => (d === 1 ? "1 dia antes" : `${d} dias antes`);

function Switch({ on, disabled, label, onChange }: { on: boolean; disabled?: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={`nt-switch${on ? " on" : ""}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

/** Escolher quais avisos receber (por conta) e ativar as notificações neste aparelho. */
export default function NotificationsModal({ supabase, preview, onClose }: {
  supabase: SupabaseClient | null;
  /** Dados para montar a prévia do resumo de domingo aqui mesmo (sem eles, a prévia não aparece). */
  preview?: PreviewData | null;
  onClose: () => void;
}) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState<"" | "on" | "off" | "test" | "weekly">("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  // Prévia do resumo de domingo: as últimas 8 semanas fechadas, a mais recente primeiro.
  const weeks = useMemo(() => closedWeeks(todayLocal()), []);
  const [previewEnd, setPreviewEnd] = useState(weeks[0].end);
  const previewWeek = weeks.find(w => w.end === previewEnd) ?? weeks[0];
  // Prévia do resumo do mês: os últimos 12 meses fechados, o mais recente primeiro.
  const months = useMemo(() => closedMonths(todayLocal()), []);
  const [previewMonth, setPreviewMonth] = useState(months[0].month);
  const previewMonthPick = months.find(m => m.month === previewMonth) ?? months[0];
  const [previewKind, setPreviewKind] = useState<"week" | "month">("week");
  const previewMessage = useMemo(() => {
    if (!preview) return null;
    return previewKind === "week" ? weekPreview(preview, previewWeek.end) : monthPreview(preview, previewMonthPick.month);
  }, [preview, previewKind, previewWeek.end, previewMonthPick.month]);

  const [prefs, setPrefs] = useState<NotificationPrefs | null>(supabase ? null : DEFAULT_PREFS);
  const [saved, setSaved] = useState("");
  const saving = useRef(0);
  // Uma gravação por vez, na ordem dos toques: a última escolha é a que fica no banco.
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => { pushState().then(setState).catch(() => setState("unsupported")); }, []);
  useEffect(() => {
    if (!supabase) return;
    getNotificationPrefs(supabase).then(setPrefs).catch(e => { setPrefs(DEFAULT_PREFS); setError(messageOf(e)); });
  }, [supabase]);

  async function changePrefs(patch: Partial<NotificationPrefs>) {
    if (!supabase || !prefs) return;
    const before = prefs;
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setError("");
    setSaved("");
    const id = ++saving.current;
    try {
      const job = queue.current.catch(() => {}).then(() => saveNotificationPrefs(supabase, next));
      queue.current = job;
      await job;
      if (id === saving.current) setSaved("Preferência salva.");
    } catch (e) {
      if (id === saving.current) { setPrefs(before); setError(messageOf(e)); }
    }
  }

  async function run(kind: "on" | "off" | "test" | "weekly", action: () => Promise<void>, done: string) {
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
      <div className="modal nt-modal" role="dialog" aria-modal="true" aria-labelledby="nt-title">
        <div className="modal-head">
          <div><span className="eyebrow">NOTIFICAÇÕES</span><h2 id="nt-title">Resumo e avisos</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>

        <p className="nt-lead">Escolha o que quer receber. A escolha vale para todos os seus aparelhos.</p>
        <div className="nt-prefs" aria-busy={!prefs}>
          <div className="nt-pref">
            <span><b>Resumo do mês</b><small>Todo dia 1º, por volta das {prefs?.sendHour ?? 9}h, como foi o mês que acabou.</small></span>
            <Switch label="Resumo do mês" on={!!prefs?.monthlySummary} disabled={!supabase || !prefs} onChange={v => changePrefs({ monthlySummary: v })} />
          </div>
          <div className="nt-pref">
            <span><b>Resumo da semana</b><small>Todo domingo, por volta das {prefs?.sendHour ?? 9}h, quanto você gastou na semana comparado com a anterior.</small></span>
            <Switch label="Resumo da semana" on={!!prefs?.weeklySummary} disabled={!supabase || !prefs} onChange={v => changePrefs({ weeklySummary: v })} />
          </div>
          <div className="nt-pref">
            <span><b>Orçamento</b><small>Na hora do lançamento, quando uma categoria com limite chega a 80% e a 100% no mês, ou o gasto da semana (geral ou de uma categoria com teto semanal) chega a 80% e a 100% do teto.</small></span>
            <Switch label="Orçamento" on={!!prefs?.budget} disabled={!supabase || !prefs} onChange={v => changePrefs({ budget: v })} />
          </div>
          <div className="nt-pref">
            <span><b>Contas a vencer</b><small>{daysText(prefs?.dueDays ?? 2)}, por volta das {prefs?.sendHour ?? 9}h, da fatura do cartão e das despesas que repetem todo mês.</small></span>
            <Switch label="Contas a vencer" on={!!prefs?.due} disabled={!supabase || !prefs} onChange={v => changePrefs({ due: v })} />
            {prefs?.due && (
              <div className="nt-days" role="radiogroup" aria-label="Avisar quantos dias antes">
                <span>Avisar</span>
                {([1, 2, 3] as const).map(d => (
                  <button key={d} type="button" role="radio" aria-label={daysText(d)} aria-checked={prefs.dueDays === d} disabled={!supabase}
                    className={prefs.dueDays === d ? "selected" : ""} onClick={() => { if (prefs.dueDays !== d) changePrefs({ dueDays: d }); }}>
                    {d === 1 ? "1 dia" : `${d} dias`}
                  </button>
                ))}
                <span>antes</span>
              </div>
            )}
          </div>
          {(!prefs || prefs.monthlySummary || prefs.weeklySummary || prefs.due) && (
            <div className="nt-pref">
              <span><b>Horário</b><small>Dos resumos e das contas a vencer.</small></span>
              <div className="nt-days nt-hours" role="radiogroup" aria-label="Horário dos avisos">
                {([[9, "Manhã", "9h"], [20, "Noite", "20h"]] as const).map(([h, label, time]) => (
                  <button key={h} type="button" role="radio" aria-checked={(prefs?.sendHour ?? 9) === h} aria-label={`${label}, por volta das ${time}`}
                    disabled={!supabase || !prefs} className={(prefs?.sendHour ?? 9) === h ? "selected" : ""}
                    onClick={() => { if (prefs && prefs.sendHour !== h) changePrefs({ sendHour: h }); }}>
                    {label} <small>{time}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <p className="nt-saved" role="status">{saved}</p>

        <details className="nt-examples">
          <summary>Ver como os avisos aparecem</summary>
          <div className="nt-example" aria-label="Exemplo de notificação do resumo">
            <span className="brand-mark nt-icon" aria-hidden="true">P</span>
            <span><b>Resumo de novembro</b><small>Você gastou R$ 2.340,00 (12% a menos que outubro) e recebeu R$ 4.800,00. Sobrou R$ 2.460,00.</small></span>
          </div>
          <div className="nt-example" aria-label="Exemplo de resumo da semana">
            <span className="brand-mark nt-icon" aria-hidden="true">P</span>
            <span><b>Sua semana (23/11 a 29/11)</b><small>Você gastou R$ 412,30 (18% a menos que a semana anterior). Maior gasto: Alimentação (R$ 198,50).</small></span>
          </div>
          <div className="nt-example" aria-label="Exemplo de aviso de orçamento">
            <span className="brand-mark nt-icon" aria-hidden="true">P</span>
            <span><b>Alimentação: 85% do limite</b><small>Você já gastou R$ 850,00 de R$ 1.000,00 em dezembro. Restam R$ 150,00.</small></span>
          </div>
          <div className="nt-example" aria-label="Exemplo de aviso do teto da semana">
            <span className="brand-mark nt-icon" aria-hidden="true">P</span>
            <span><b>Semana: 85% do teto</b><small>Você já gastou R$ 425,00 de R$ 500,00 nesta semana. Restam R$ 75,00 até domingo (cerca de R$ 25,00/dia).</small></span>
          </div>
          <div className="nt-example" aria-label="Exemplo de aviso de conta a vencer">
            <span className="brand-mark nt-icon" aria-hidden="true">P</span>
            <span><b>2 contas vencem {(prefs?.dueDays ?? 2) === 1 ? "amanhã" : `em ${prefs?.dueDays ?? 2} dias`}</b><small>Dia 10/12 (quinta): Aluguel R$ 1.500,00 e Fatura do Nubank R$ 820,00. Total R$ 2.320,00.</small></span>
          </div>
        </details>

        {preview && previewMessage && (
          <section className="nt-preview" aria-labelledby="nt-preview-title">
            <h3 id="nt-preview-title" className="nt-preview-title">Prévia dos resumos</h3>
            <div className="segmented nt-preview-kind" role="radiogroup" aria-label="Qual resumo">
              {([["week", "Domingo (semana)"], ["month", "Dia 1º (mês)"]] as const).map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={previewKind === k} disabled={!!busy}
                  className={previewKind === k ? "selected" : ""} onClick={() => { setPreviewKind(k); setInfo(""); setError(""); }}>{label}</button>
              ))}
            </div>
            {previewKind === "week" ? (
              <label className="nt-preview-week">Semana
                <select aria-label="Semana da prévia" value={previewWeek.end} disabled={!!busy} onChange={e => { setPreviewEnd(e.target.value); setInfo(""); setError(""); }}>
                  {weeks.map((w, i) => <option key={w.end} value={w.end}>{i === 0 ? `Última semana (${w.label})` : w.label}</option>)}
                </select>
              </label>
            ) : (
              <label className="nt-preview-week">Mês
                <select aria-label="Mês da prévia" value={previewMonthPick.month} disabled={!!busy} onChange={e => { setPreviewMonth(e.target.value); setInfo(""); setError(""); }}>
                  {months.map((m, i) => <option key={m.month} value={m.month}>{i === 0 ? `Último mês (${m.label})` : m.label}</option>)}
                </select>
              </label>
            )}
            <div className="nt-example nt-preview-card" aria-label={previewKind === "week" ? "Notificação da semana escolhida" : "Notificação do mês escolhido"} aria-live="polite">
              <span className="brand-mark nt-icon" aria-hidden="true">P</span>
              <span><b>{previewMessage.title}</b><small>{previewMessage.body}</small></span>
            </div>
            {supabase && state === "on" ? (
              <button type="button" className="nt-preview-button" disabled={!!busy}
                onClick={() => previewKind === "week"
                  ? run("weekly", () => sendWeeklyPreview(supabase, previewWeek.end), `Enviado! O resumo de ${previewWeek.label} deve chegar em alguns segundos, do jeito que chega no domingo.`)
                  : run("weekly", () => sendMonthlyPreview(supabase, previewMonthPick.month), `Enviado! O resumo de ${previewMonthPick.label} deve chegar em alguns segundos, do jeito que chega no dia 1º.`)}>
                <CalendarCheck size={15} /> {busy === "weekly" ? "Enviando..." : "Receber esta prévia nos meus aparelhos"}
              </button>
            ) : (
              <p className="nt-preview-note">É assim que chega {previewKind === "week" ? "no domingo" : "no dia 1º"}{supabase ? ". Com as notificações ativadas, dá para receber esta prévia no aparelho." : ", com uma conta online e as notificações ativadas."}</p>
            )}
          </section>
        )}

        {!supabase ? (
          <p className="form-info">As notificações funcionam com uma conta online. No modo demonstração, os dados ficam só neste navegador e não dá para escolher os avisos.</p>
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
            onClick={() => run("on", () => enablePush(supabase), "Pronto! Os avisos que você escolheu vão chegar neste aparelho.")}>
            <BellRing size={16} /> {busy === "on" ? "Ativando..." : "Ativar notificações"}
          </button>
        )}

        {error && <p className="form-error nt-msg" role="alert">{error}</p>}
        {info && <p className="form-info nt-msg" role="status">{info}</p>}
        {supabase && state !== null && <p className="form-note">Ativar vale só para este aparelho. Ative em cada celular ou computador onde quiser receber.</p>}
      </div>
    </div>
  );
}
