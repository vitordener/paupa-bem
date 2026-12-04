// Notificações no celular (Web Push): ativar, desativar e pedir um teste.
import type { SupabaseClient } from "@supabase/supabase-js";

/** Chave pública do servidor de notificações (a privada fica no Vault do Supabase). */
const VAPID_PUBLIC = "BHPkqFM7h3NuJbf4-P3kbcApKuMhA3qTfDA7clxbDfAAsgdKudoSsdN465dFy8t5SbRxEdvGagfsW2FsY8tpduA";

export type PushState = "unsupported" | "ios-install" | "denied" | "off" | "on";

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function keyBytes(base64url: string) {
  const b64 = base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4);
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

async function registration() {
  if (!("serviceWorker" in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

export async function pushState(): Promise<PushState> {
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  // No iPhone, só funciona com o app instalado na Tela de Início.
  if (!supported) return isIos() && !standalone() ? "ios-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

export class PushError extends Error {}

export async function enablePush(supabase: SupabaseClient) {
  const reg = await registration();
  if (!reg) throw new PushError("Abra o app instalado (ou o site publicado) para ativar as notificações.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new PushError("Você não permitiu as notificações. Dá para liberar nas configurações do navegador.");
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) });
    } catch {
      throw new PushError("Não foi possível ativar as notificações neste aparelho.");
    }
  }
  const json = sub.toJSON();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: json.endpoint, p_p256dh: json.keys?.p256dh, p_auth: json.keys?.auth,
  });
  if (error) throw new PushError("Não foi possível salvar. Verifique a conexão e tente de novo.");
}

export async function disablePush(supabase: SupabaseClient) {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}

/** Envia agora o resumo do mês atual (até hoje) para os aparelhos da pessoa. */
export async function sendTestPush(supabase: SupabaseClient) {
  const { data, error } = await supabase.functions.invoke("monthly-summary", { body: { mode: "test" } });
  if (error || !data || data.sent === 0) throw new PushError("Não foi possível enviar o teste agora. Tente de novo em instantes.");
}

/** Quais avisos a pessoa quer receber (vale para todos os aparelhos da conta). */
export type NotificationPrefs = {
  monthlySummary: boolean; weeklySummary: boolean; budget: boolean; due: boolean; dueDays: 1 | 2 | 3;
  /** Horário (Brasília) dos resumos e das contas a vencer. */
  sendHour: 9 | 20;
};

export const DEFAULT_PREFS: NotificationPrefs = { monthlySummary: true, weeklySummary: true, budget: true, due: true, dueDays: 2, sendHour: 9 };

export async function getNotificationPrefs(supabase: SupabaseClient): Promise<NotificationPrefs> {
  const { data, error } = await supabase.from("notification_prefs").select("monthly_summary, weekly_summary, budget, due, due_days, send_hour").maybeSingle();
  if (error) throw new PushError("Não foi possível carregar suas preferências.");
  if (!data) return DEFAULT_PREFS;
  const days = Number(data.due_days);
  return {
    monthlySummary: data.monthly_summary, weeklySummary: data.weekly_summary, budget: data.budget, due: data.due, dueDays: days === 1 || days === 3 ? days : 2,
    sendHour: Number(data.send_hour) === 20 ? 20 : 9,
  };
}

export async function saveNotificationPrefs(supabase: SupabaseClient, prefs: NotificationPrefs) {
  const { data: auth } = await supabase.auth.getSession();
  const userId = auth.session?.user.id;
  if (!userId) throw new PushError("Entre de novo na sua conta para salvar.");
  const { error } = await supabase.from("notification_prefs").upsert({
    user_id: userId, monthly_summary: prefs.monthlySummary, weekly_summary: prefs.weeklySummary, budget: prefs.budget, due: prefs.due,
    due_days: prefs.dueDays, send_hour: prefs.sendHour, updated_at: new Date().toISOString(),
  });
  if (error) throw new PushError("Não foi possível salvar a preferência. Verifique a conexão e tente de novo.");
}

/** Prévia do resumo de domingo, só nos aparelhos deste usuário. `end`: domingo da semana (sem ele, a última fechada). */
export async function sendWeeklyPreview(supabase: SupabaseClient, end?: string) {
  const { data, error } = await supabase.functions.invoke("monthly-summary", { body: end ? { mode: "weekly-test", end } : { mode: "weekly-test" } });
  if (error || !data || data.sent === 0) throw new PushError("Não foi possível enviar a prévia agora. Tente de novo em instantes.");
}

/** Prévia do resumo do mês (dia 1º) de um mês fechado `month` (AAAA-MM), só nos aparelhos deste usuário. */
export async function sendMonthlyPreview(supabase: SupabaseClient, month: string) {
  const { data, error } = await supabase.functions.invoke("monthly-summary", { body: { mode: "test", month } });
  if (error || !data || data.sent === 0) throw new PushError("Não foi possível enviar a prévia agora. Tente de novo em instantes.");
}
