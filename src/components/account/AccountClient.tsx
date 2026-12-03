"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiClientError } from "@/lib/ui/api";
import type { NavUser } from "@/app/components/NavbarUserMenu";

type LlmKeyStatus = {
  configured: boolean;
  last4: string | null;
  updatedAt: string | null;
};

export default function AccountClient({ user }: { user: NavUser }) {
  const router = useRouter();

  const [username, setUsername] = useState("");
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [usernameError, setUsernameError] = useState("");
  const [usernameDone, setUsernameDone] = useState(Boolean(user.username));

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwSaving, setPwSaving] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwMessage, setPwMessage] = useState("");

  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const [llmKeyStatus, setLlmKeyStatus] = useState<LlmKeyStatus | null>(null);
  const [llmKeyInput, setLlmKeyInput] = useState("");
  const [llmKeySaving, setLlmKeySaving] = useState(false);
  const [llmKeyError, setLlmKeyError] = useState("");
  const [llmKeyMessage, setLlmKeyMessage] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch<LlmKeyStatus>("/api/auth/llm-key")
      .then((status) => {
        if (active) setLlmKeyStatus(status);
      })
      .catch(() => {
        // leave null if unable to load
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSaveLlmKey(event: FormEvent) {
    event.preventDefault();
    if (llmKeySaving) return;
    setLlmKeySaving(true);
    setLlmKeyError("");
    setLlmKeyMessage("");
    try {
      const status = await apiFetch<LlmKeyStatus>("/api/auth/llm-key", {
        method: "PUT",
        body: JSON.stringify({ apiKey: llmKeyInput.trim() }),
      });
      setLlmKeyStatus(status);
      setLlmKeyInput("");
      setLlmKeyMessage(
        "Personal Anthropic API key saved. It will be used on both the website and the MuseScore plugin.",
      );
    } catch (err) {
      setLlmKeyError(
        err instanceof ApiClientError
          ? err.message
          : "Could not save Anthropic API key.",
      );
    } finally {
      setLlmKeySaving(false);
    }
  }

  async function handleRemoveLlmKey() {
    if (llmKeySaving) return;
    setLlmKeySaving(true);
    setLlmKeyError("");
    setLlmKeyMessage("");
    try {
      const status = await apiFetch<LlmKeyStatus>("/api/auth/llm-key", {
        method: "DELETE",
      });
      setLlmKeyStatus(status);
      setLlmKeyMessage(
        "Personal key removed. AI features will use the server's shared key (if configured).",
      );
    } catch (err) {
      setLlmKeyError(
        err instanceof ApiClientError
          ? err.message
          : "Could not remove Anthropic API key.",
      );
    } finally {
      setLlmKeySaving(false);
    }
  }

  async function handleClaimUsername(event: FormEvent) {
    event.preventDefault();
    if (usernameSaving) return;
    setUsernameSaving(true);
    setUsernameError("");
    try {
      await apiFetch("/api/auth/username", {
        method: "POST",
        body: JSON.stringify({ username: username.trim().toLowerCase() }),
      });
      setUsernameDone(true);
      router.refresh();
    } catch (err) {
      setUsernameError(
        err instanceof ApiClientError ? err.message : "Could not claim username.",
      );
    } finally {
      setUsernameSaving(false);
    }
  }

  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    if (pwSaving) return;
    setPwSaving(true);
    setPwError("");
    setPwMessage("");
    try {
      await apiFetch("/api/auth/password", {
        method: "POST",
        body: JSON.stringify({
          currentPassword: currentPassword || undefined,
          password: newPassword,
        }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setPwMessage("Password updated. Other sessions have been signed out.");
    } catch (err) {
      setPwError(
        err instanceof ApiClientError ? err.message : "Could not update password.",
      );
    } finally {
      setPwSaving(false);
    }
  }

  async function handleDeleteAccount(event: FormEvent) {
    event.preventDefault();
    if (deleting) return;
    if (deleteConfirm.trim() !== "DELETE") {
      setDeleteError('Type "DELETE" to confirm account deletion.');
      return;
    }
    setDeleting(true);
    setDeleteError("");
    try {
      await apiFetch("/api/auth/account", {
        method: "DELETE",
        body: JSON.stringify({}),
      });
      router.push("/");
      router.refresh();
    } catch (err) {
      setDeleteError(
        err instanceof ApiClientError ? err.message : "Could not delete account.",
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <div className="eyebrow">Profile &amp; Security</div>
        <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">Account</h1>
      </div>

      <section className="rounded-xl border border-[var(--line)] bg-white p-6">
        <h2 className="text-lg font-semibold">Identity</h2>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <dt className="font-mono text-xs uppercase text-[var(--ink-3)]">
            Email
          </dt>
          <dd className="sm:col-span-2">{user.email ?? "Not set"}</dd>
          <dt className="font-mono text-xs uppercase text-[var(--ink-3)]">
            Username
          </dt>
          <dd className="sm:col-span-2 font-mono">
            {user.username ? `@${user.username}` : "Unclaimed"}
          </dd>
        </dl>

        {!usernameDone && (
          <form
            onSubmit={handleClaimUsername}
            className="aibox mt-5 flex flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="flex-1">
              <label
                htmlFor="claim-username"
                className="mb-1 block text-xs font-semibold"
              >
                Claim your username
              </label>
              <input
                id="claim-username"
                type="text"
                required
                placeholder="e.g. maya-okafor"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="h-9 w-full rounded-md border border-[var(--line)] bg-white px-3 font-mono text-xs outline-none focus:border-primary"
              />
              {usernameError && (
                <p className="mt-1 text-xs text-[var(--del)]">{usernameError}</p>
              )}
            </div>
            <button
              type="submit"
              disabled={usernameSaving}
              className="h-9 rounded-md bg-secondary px-4 text-xs font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {usernameSaving ? "Saving..." : "Save Username"}
            </button>
          </form>
        )}
      </section>

      <section className="rounded-xl border border-[var(--line)] bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Anthropic API Key (BYOK)</h2>
            <p className="mt-1 text-xs text-[var(--ink-2)]">
              Optional. Provide your own Anthropic key for AI commit
              suggestions, commit summaries, and conflict notes. Stored
              encrypted in Supabase and shared automatically with the MuseScore
              plugin. When unset, ScoreControl falls back to the server key.
            </p>
          </div>
          {llmKeyStatus?.configured && (
            <span className="rounded-full bg-[var(--add-bg)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--add)]">
              Active · ••••{llmKeyStatus.last4}
            </span>
          )}
        </div>

        <form onSubmit={handleSaveLlmKey} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor="anthropic-key"
              className="mb-1 block text-xs font-semibold text-[var(--ink)]"
            >
              {llmKeyStatus?.configured
                ? "Replace Anthropic API key"
                : "Anthropic API key"}
            </label>
            <input
              id="anthropic-key"
              type="password"
              required
              autoComplete="off"
              placeholder="sk-ant-api03-..."
              value={llmKeyInput}
              onChange={(e) => setLlmKeyInput(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--line)] px-3 font-mono text-xs outline-none focus:border-primary"
            />
          </div>
          {llmKeyError && (
            <p className="text-sm text-[var(--del)]">{llmKeyError}</p>
          )}
          {llmKeyMessage && (
            <p className="text-sm text-[var(--add)]">{llmKeyMessage}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={llmKeySaving || !llmKeyInput.trim()}
              className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {llmKeySaving
                ? "Saving..."
                : llmKeyStatus?.configured
                  ? "Update Key"
                  : "Save Key"}
            </button>
            {llmKeyStatus?.configured && (
              <button
                type="button"
                onClick={handleRemoveLlmKey}
                disabled={llmKeySaving}
                className="rounded-md border border-[var(--line)] px-4 py-2 text-sm font-medium text-[var(--ink-2)] hover:border-[var(--del)] hover:text-[var(--del)] disabled:opacity-60"
              >
                Remove Key
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-[var(--line)] bg-white p-6">
        <h2 className="text-lg font-semibold">Change Password</h2>
        <form onSubmit={handleChangePassword} className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="curr-pw"
              className="mb-1 block text-xs font-semibold text-[var(--ink)]"
            >
              Current password
            </label>
            <input
              id="curr-pw"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary"
            />
          </div>
          <div>
            <label
              htmlFor="new-pw"
              className="mb-1 block text-xs font-semibold text-[var(--ink)]"
            >
              New password
            </label>
            <input
              id="new-pw"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary"
            />
          </div>
          {pwError && <p className="text-sm text-[var(--del)]">{pwError}</p>}
          {pwMessage && (
            <p className="text-sm text-[var(--add)]">{pwMessage}</p>
          )}
          <button
            type="submit"
            disabled={pwSaving}
            className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
          >
            {pwSaving ? "Updating..." : "Update Password"}
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-[var(--del)]/35 bg-white p-6">
        <h2 className="text-lg font-semibold text-[var(--del)]">Danger Zone</h2>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          Permanently delete your account. Projects you own must be deleted or
          transferred first.
        </p>
        <form
          onSubmit={handleDeleteAccount}
          className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center"
        >
          <input
            type="text"
            placeholder='Type "DELETE" to confirm'
            value={deleteConfirm}
            onChange={(e) => setDeleteConfirm(e.target.value)}
            className="h-10 flex-1 rounded-md border border-[var(--line)] px-3 font-mono text-xs outline-none focus:border-[var(--del)]"
          />
          <button
            type="submit"
            disabled={deleting}
            className="h-10 rounded-md border border-[var(--del)] px-4 text-sm font-semibold text-[var(--del)] hover:bg-[var(--del-bg)] disabled:opacity-60"
          >
            {deleting ? "Deleting..." : "Delete Account"}
          </button>
        </form>
        {deleteError && (
          <p className="mt-2 text-sm text-[var(--del)]">{deleteError}</p>
        )}
      </section>
    </div>
  );
}
