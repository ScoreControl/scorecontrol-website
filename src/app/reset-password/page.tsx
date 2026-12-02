"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import SiteLayout from "../components/SiteLayout";

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tokenHash =
    searchParams.get("token_hash") ?? searchParams.get("tokenHash") ?? "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    if (!tokenHash) {
      setError("Missing or invalid recovery link. Request a new password reset.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenHash, password }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setError(
          typeof data?.error?.message === "string"
            ? data.error.message
            : "Could not reset password. Your link may have expired.",
        );
        return;
      }

      router.push("/projects");
      router.refresh();
    } catch {
      setError("Could not connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="reset-heading"
      className="mx-auto flex w-full max-w-5xl flex-col items-center"
    >
      <h1
        id="reset-heading"
        className="text-center text-3xl font-bold tracking-tight text-primary sm:text-4xl"
      >
        Choose a new password.
      </h1>

      <div className="relative isolate mt-10 flex w-full justify-center py-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center overflow-hidden"
        >
          <div
            className="h-full w-full max-w-[700px] bg-secondary opacity-30"
            style={{
              maskImage: "url('/images/signin_background.png')",
              maskSize: "contain",
              maskPosition: "center",
              maskRepeat: "no-repeat",
              WebkitMaskImage: "url('/images/signin_background.png')",
              WebkitMaskSize: "contain",
              WebkitMaskPosition: "center",
              WebkitMaskRepeat: "no-repeat",
            }}
          />
        </div>

        <form
          onSubmit={handleSubmit}
          aria-busy={loading}
          className="w-full max-w-[380px] space-y-5 rounded-3xl bg-white px-6 py-8 text-[#1f2328] shadow-[0_16px_32px_rgba(0,0,0,0.22)] sm:px-8 sm:py-10"
        >
          <div>
            <label
              htmlFor="new-password"
              className="mb-2 block text-sm font-medium"
            >
              New password
            </label>
            <input
              id="new-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/25"
            />
          </div>

          <div>
            <label
              htmlFor="confirm-password"
              className="mb-2 block text-sm font-medium"
            >
              Confirm new password
            </label>
            <input
              id="confirm-password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              className="h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/25"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="h-11 w-full rounded-lg bg-secondary text-base font-semibold text-white transition hover:bg-secondary/90 disabled:opacity-60"
          >
            {loading ? "Updating..." : "Update Password"}
          </button>

          <p className="text-center text-xs">
            <Link href="/login" className="text-secondary underline">
              Back to Sign In
            </Link>
          </p>
        </form>
      </div>
    </section>
  );
}

export default function ResetPasswordPage() {
  return (
    <SiteLayout>
      <Suspense fallback={null}>
        <ResetPasswordForm />
      </Suspense>
    </SiteLayout>
  );
}
