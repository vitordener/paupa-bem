import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Aceita a chave "publishable" (nova) ou a "anon" (legada). Ambas são públicas por design:
// a proteção dos dados vem das políticas RLS no banco. Nunca use a chave service_role aqui.
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const hasSupabaseConfig = Boolean(url && publicKey);
export const supabase = hasSupabaseConfig ? createClient(url!, publicKey!) : null;

// Links de e-mail do Supabase (recuperação de senha, confirmação) chegam com dados no "#" da URL.
// Lemos isso aqui, antes de o cliente processar e limpar a URL.
const hash = typeof window !== "undefined" ? new URLSearchParams(window.location.hash.slice(1)) : null;
export const openedFromRecoveryLink = hash?.get("type") === "recovery";
export const authLinkError = hash?.get("error_code")
  ? hash.get("error_code") === "otp_expired"
    ? "Este link expirou ou já foi usado. Peça um novo."
    : "Não foi possível validar o link. Tente novamente."
  : "";
