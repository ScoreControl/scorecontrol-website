"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { apiFetch, ApiClientError } from "@/lib/ui/api";
import type { NavUser } from "@/app/components/NavbarUserMenu";

export default function SetupPasswordClient({
  user,
  nextPath,
}: {
  user: NavUser;
  nextPath: string;
}) {
  const router = useRouter();
  const needsUsername = !user.username;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;

    const cleanUsername = username.trim().toLowerCase();
    if (needsUsername && !cleanUsername) {
      setError("Choose a username to finish setting up your account.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      if (needsUsername) {
        await apiFetch("/api/auth/username", {
          method: "POST",
          body: JSON.stringify({ username: cleanUsername }),
        });
      }
      await apiFetch("/api/auth/password", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      router.replace(nextPath);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not finish account setup.",
      );
      setSaving(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
    } finally {
      posthog.reset();
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <div className="mx-auto max-w-md py-6">
      <div className="rounded-xl border border-[var(--line)] bg-white p-6 shadow-sm sm:p-8">
        <div className="eyebrow">One-time account setup</div>
        <h1 className="mt-1 text-2xl font-bold text-[var(--ink)]">
          Set a ScoreControl password
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
          You signed in with Google. Creating a password links email &amp;
          password login to your account so you can also sign in from the{" "}
          <strong>MuseScore 4 plugin</strong> without Google.
        </p>

        <div className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs">
          <span className="font-mono text-[11px] uppercase text-[var(--ink-3)]">
            Google account
          </span>
          <div className="mt-0.5 font-mono font-semibold text-[var(--ink)]">
            {user.email ?? "Signed-in user"}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {needsUsername && (
            <div>
              <label
                htmlFor="setup-username"
                className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
              >
                Username
              </label>
              <input
                id="setup-username"
                type="text"
                required
                autoComplete="username"
                placeholder="e.g. clara-schumann"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="h-10 w-full rounded-md border border-[var(--line)] px-3 font-mono text-sm outline-none focus:border-primary"
              />
              <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                Lowercase letters, numbers, and single hyphens. Used for project
                URLs and plugin sign-in.
              </p>
            </div>
          )}

          <div>
            <label
              htmlFor="setup-password"
              className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
            >
              Password
            </label>
            <input
              id="setup-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary"
            />
          </div>

          <div>
            <label
              htmlFor="setup-password-confirm"
              className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
            >
              Confirm password
            </label>
            <input
              id="setup-password-confirm"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="Re-enter your password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-md border border-[var(--del)]/30 bg-[var(--del-bg)] px-3 py-2 text-xs text-[var(--del)]"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-md bg-secondary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-secondary/90 disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save password & continue"}
          </button>
        </form>

        <div className="mt-5 border-t border-[var(--line)] pt-4 text-center">
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="text-xs text-[var(--ink-2)] hover:text-secondary hover:underline"
          >
            {signingOut ? "Signing out..." : "Sign out and use another account"}
          </button>
        </div>
      </div>
    </div>
  );
}
