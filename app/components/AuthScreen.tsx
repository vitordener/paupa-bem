"use client";

import { useState } from "react";
import { Lock, Mail, Sparkles } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Mode = "login" | "signup";

/** Traduz as mensagens de erro mais comuns do Supabase Auth. */
function friendlyError(error: { message: string; name?: string; status?: number }) {
  const m = error.message.toLowerCase();
  if (error.name === "AuthRetryableFetchError" || error.status === 0 || m.includes("failed to fetch") || m.includes("network"))
    return "Sem conexão com o servidor. Verifique sua internet e tente de novo.";
  if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.";
  if (m.includes("already registered")) return "Este e-mail já tem cadastro. Tente entrar.";
  if (m.includes("password should be")) return "A senha precisa ter pelo menos 8 caracteres.";
  if (m.includes("rate limit") || m.includes("too many")) return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  if (m.includes("invalid") && m.includes("email")) return "Informe um e-mail válido.";
  return "Não foi possível concluir. Tente novamente.";
}

export default function AuthScreen({ supabase }: { supabase: SupabaseClient }) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
    setInfo("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    if (mode === "signup" && password.length < 8) {
      setError("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }
    setBusy(true);
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) setError(friendlyError(error));
      } else {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) setError(friendlyError(error));
        else if (!data.session) {
          setInfo("Conta criada! Enviamos um link de confirmação para o seu e-mail. Depois de confirmar, é só entrar.");
          setMode("login");
          setPassword("");
        }
      }
    } catch {
      setError("Sem conexão com o servidor. Verifique sua internet.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand auth-brand"><div className="brand-mark">P</div><span>poupa<span>bem</span></span></div>
        <h1>{mode === "login" ? "Bem-vindo de volta" : "Crie sua conta"}</h1>
        <p className="auth-sub">
          {mode === "login" ? "Entre para ver sua vida financeira." : "Comece a organizar seu dinheiro em poucos minutos."}
        </p>

        <div className="segmented">
          <button type="button" className={mode === "login" ? "selected income-tab" : ""} onClick={() => switchMode("login")}>Entrar</button>
          <button type="button" className={mode === "signup" ? "selected income-tab" : ""} onClick={() => switchMode("signup")}>Criar conta</button>
        </div>

        <label>E-mail
          <span className="auth-input"><Mail size={16} />
            <input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="voce@email.com" />
          </span>
        </label>
        <label>Senha
          <span className="auth-input"><Lock size={16} />
            <input type="password" required minLength={mode === "signup" ? 8 : undefined}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password} onChange={e => setPassword(e.target.value)}
              placeholder={mode === "signup" ? "Mínimo de 8 caracteres" : "Sua senha"} />
          </span>
        </label>

        {error && <p className="form-error" role="alert">{error}</p>}
        {info && <p className="form-info" role="status">{info}</p>}

        <button className="primary-button submit-button" type="submit" disabled={busy}>
          {busy ? "Aguarde..." : mode === "login" ? "Entrar" : "Criar conta"}
        </button>

        <div className="tip-box auth-tip"><Sparkles size={17} /><div><b>Seus dados são só seus</b><p>Cada conta enxerga apenas os próprios lançamentos.</p></div></div>
      </form>
    </main>
  );
}
