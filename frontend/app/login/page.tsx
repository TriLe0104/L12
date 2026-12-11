"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { AuthScreen } from "@/components/AuthScreen";
import { useClawReveal } from "@/components/ClawReveal";
import { LANDING, useAuth } from "@/lib/auth";
import { bounceKvmIframe } from "@/lib/kvmFrame";
import { useUiTheme } from "@/lib/ui-theme";

export default function LoginPage() {
  const { user, loading, signIn } = useAuth();
  const { theme } = useUiTheme();
  const scc =
    theme === "scc" ||
    (typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "scc");
  const home = scc ? "/maxlps" : LANDING;
  const claw = useClawReveal();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hold = useRef(false);
  const kvmFrame = bounceKvmIframe();

  useEffect(() => {
    bounceKvmIframe();
  }, []);

  useEffect(() => {
    if (bounceKvmIframe()) return;
    if (!loading && user && !hold.current && !claw.active) router.replace(home);
  }, [loading, user, router, claw.active, home]);

  if (kvmFrame) return null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    hold.current = true;
    try {
      await signIn(email.trim(), password);
      claw.arm();
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      router.replace(home);
      await claw.play();
      if (window.location.pathname.startsWith("/login")) router.replace(home);
    } catch (err) {
      hold.current = false;
      claw.disarm();
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthScreen>
      <form onSubmit={onSubmit} className="auth-form">
        <h2>Sign in</h2>
        <label>
          Email
          <input
            className="field"
            type="text"
            inputMode="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            className="field"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <p className="hint">Accounts are created by an administrator.</p>
      </form>
    </AuthScreen>
  );
}
