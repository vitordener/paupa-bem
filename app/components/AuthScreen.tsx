"use client";

import { useState } from "react";
import { Lock, Mail, Sparkles } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";

type Mode = "login" | "signup" | "forgot";

/** Traduz as mensagens de erro mais comuns do Supabase Auth. */
function friendlyError(error: { message: string; name?: string; status?: number }) {
  const m = error.message.toLowerCase();
  if (error.name === "AuthRetryableFetchError" || error.status === 0 || m.includes("failed to fetch") || m.includes("network"))
    return "Sem conexão com o servidor. Verifique sua internet e tente de novo.";
  if (m.includes("invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar. Verifique sua caixa de entrada.";
  if (m.includes("already registered")) return "Este e-mail já tem cadastro. Tente entrar.";
  if (m.includes("should be different")) return "A nova senha precisa ser diferente da anterior.";
  if (m.includes("password should be") || m.includes("weak")) return "A senha precisa ter pelo menos 8 caracteres.";
  if (m.includes("rate limit") || m.includes("too many") || m.includes("security purposes"))
    return "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
  if (m.includes("invalid") && m.includes("email")) return "Informe um e-mail válido.";
  if (m.includes("session") && (m.includes("missing") || m.includes("expired")))
    return "Sua sessão expirou. Peça um novo link de recuperação.";
  return "Não foi possível concluir. Tente novamente.";
}

function Brand() {
  return <div className="brand auth-brand"><div className="brand-mark">P</div><span>poupa<span>bem</span></span></div>;
}

function EmailField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>E-mail
      <span className="auth-input"><Mail size={16} />
        <input type="email" required autoComplete="email" value={value} onChange={e => onChange(e.target.value)} placeholder="voce@email.com" />
      </span>
    </label>
  );
}

function PasswordField({ label, value, onChange, autoComplete, placeholder, minLength }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: string; placeholder: string; minLength?: number;
}) {
  return (
    <label>{label}
      <span className="auth-input"><Lock size={16} />
        <input type="password" required minLength={minLength} autoComplete={autoComplete}
          value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} />
      </span>
    </label>
  );
}

const TITLES: Record<Mode, [string, string]> = {
  login: ["Bem-vindo de volta", "Entre para ver sua vida financeira."],
  signup: ["Crie sua conta", "Comece a organizar seu dinheiro em poucos minutos."],
  forgot: ["Recuperar senha", "Informe seu e-mail e enviaremos um link para criar uma nova senha."],
};

export default function AuthScreen({ supabase, initialError = "" }: { supabase: SupabaseClient; initialError?: string }) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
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
      } else if (mode === "signup") {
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
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
        if (error) setError(friendlyError(error));
        else {
          // Mensagem neutra: não revela se o e-mail tem cadastro.
          setInfo("Se houver uma conta com esse e-mail, você vai receber um link para criar uma nova senha. Confira também a caixa de spam.");
          setMode("login");
        }
      }
    } catch {
      setError("Sem conexão com o servidor. Verifique sua internet.");
    } finally {
      setBusy(false);
    }
  }

  const [heading, sub] = TITLES[mode];
  const submitLabel = mode === "login" ? "Entrar" : mode === "signup" ? "Criar conta" : "Enviar link";

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <Brand />
        <h1>{heading}</h1>
        <p className="auth-sub">{sub}</p>

        {mode !== "forgot" && (
          <div className="segmented">
            <button type="button" className={mode === "login" ? "selected income-tab" : ""} onClick={() => switchMode("login")}>Entrar</button>
            <button type="button" className={mode === "signup" ? "selected income-tab" : ""} onClick={() => switchMode("signup")}>Criar conta</button>
          </div>
        )}

        <EmailField value={email} onChange={setEmail} />
        {mode !== "forgot" && (
          <PasswordField label="Senha" value={password} onChange={setPassword}
            minLength={mode === "signup" ? 8 : undefined}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            placeholder={mode === "signup" ? "Mínimo de 8 caracteres" : "Sua senha"} />
        )}
        {mode === "login" && (
          <button type="button" className="link-button auth-forgot" onClick={() => switchMode("forgot")}>Esqueci minha senha</button>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}
        {info && <p className="form-info" role="status">{info}</p>}

        <button className="primary-button submit-button" type="submit" disabled={busy}>
          {busy ? "Aguarde..." : submitLabel}
        </button>

        {mode === "forgot" ? (
          <button type="button" className="link-button auth-back" onClick={() => switchMode("login")}>← Voltar para o login</button>
        ) : (
          <div className="tip-box auth-tip"><Sparkles size={17} /><div><b>Seus dados são só seus</b><p>Cada conta enxerga apenas os próprios lançamentos.</p></div></div>
        )}
      </form>
    </main>
  );
}

/** Tela exibida quando o usuário chega pelo link de recuperação de senha. */
export function NewPasswordScreen({ supabase, onDone }: { supabase: SupabaseClient; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) { setError("A senha precisa ter pelo menos 8 caracteres."); return; }
    if (password !== confirm) { setError("As senhas não são iguais."); return; }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) setError(friendlyError(error));
      else onDone();
    } catch {
      setError("Sem conexão com o servidor. Verifique sua internet.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <form className="auth-card" onSubmit={submit}>
        <Brand />
        <h1>Crie uma nova senha</h1>
        <p className="auth-sub">Escolha uma senha com pelo menos 8 caracteres.</p>
        <PasswordField label="Nova senha" value={password} onChange={setPassword} minLength={8}
          autoComplete="new-password" placeholder="Mínimo de 8 caracteres" />
        <PasswordField label="Repita a nova senha" value={confirm} onChange={setConfirm} minLength={8}
          autoComplete="new-password" placeholder="Digite de novo" />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button submit-button" type="submit" disabled={busy}>
          {busy ? "Salvando..." : "Salvar nova senha"}
        </button>
      </form>
    </main>
  );
}
