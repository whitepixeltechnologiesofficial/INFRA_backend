"use client";

// S4-B8 — Admin login page (hidden route)

import { useState, type JSX } from "react";
import { useRouter } from "next/navigation";
import { saveAdminSession, type AdminSession } from "@/lib/web-session";
import { Icon } from "@/wpt/icons";
import { Seal } from "@/wpt/seal";

export default function AdminLoginPage(): JSX.Element {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Login failed");
        return;
      }

      // Store the admin session in its OWN slot. Writing it into
      // sealine.webSession.v1 would let the admin token enter the normal
      // user branch (and survive admin logout).
      const adminSession: AdminSession = {
        adminId: data.adminId,
        email: data.email,
        role: data.role,
        token: data.token,
      };
      saveAdminSession(adminSession);

      router.push("/wpt/a/dashboard");
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="admin-login" aria-labelledby="admin-login-title">
      <div className="admin-login-card">
        <div className="admin-login-header">
          <Seal />
          <h1 id="admin-login-title" className="admin-login-title">Sealine Admin</h1>
          <p className="admin-login-subtitle">Dashboard access</p>
        </div>

        {error && <div className="admin-login-error" role="alert">{error}</div>}

        <form onSubmit={handleSubmit} className="admin-login-form">
          <div className="admin-login-field">
            <label htmlFor="email" className="admin-login-label">Email</label>
            <input
              id="email"
              type="email"
              className="admin-login-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@sealine.example"
              required
              autoComplete="email"
              disabled={loading}
            />
          </div>

          <div className="admin-login-field">
            <label htmlFor="password" className="admin-login-label">Password</label>
            <input
              id="password"
              type="password"
              className="admin-login-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
              autoComplete="current-password"
              disabled={loading}
            />
          </div>

          <button type="submit" className="admin-login-btn" disabled={loading}>
            {loading ? (
              <>
                <span className="admin-spinner" aria-hidden="true"></span>
                Signing in…
              </>
            ) : (
              <>
                <Icon name="lock" size={18} /> Sign in
              </>
            )}
          </button>
        </form>

        <p className="admin-login-hint">
          This is a hidden administrative interface. Access is restricted to authorized personnel.
        </p>
      </div>
    </main>
  );
}