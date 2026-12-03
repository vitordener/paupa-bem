import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
// Aceita a chave "publishable" (nova) ou a "anon" (legada). Ambas são públicas por design:
// a proteção dos dados vem das políticas RLS no banco. Nunca use a chave service_role aqui.
const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const hasSupabaseConfig = Boolean(url && publicKey);
export const supabase = hasSupabaseConfig ? createClient(url!, publicKey!) : null;
