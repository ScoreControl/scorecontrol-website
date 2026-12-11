"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import InteractiveStaffBackground from "../components/InteractiveStaffBackground";
import SiteLayout from "../components/SiteLayout";
import { heroFont } from "../fonts";

const STATUS_MESSAGES: Record<string, { tone: "info" | "error"; text: string }> = {
  confirmation_failed: {
    tone: "error",
    text: "Email confirmation link was invalid or expired. Try signing in or requesting a new link.",
  },
  confirmed: {
    tone: "info",
    text: "Your email is confirmed. Sign in to continue.",
  },
  password_updated: {
    tone: "info",
    text: "Your password was updated. Sign in with your new password.",
  },
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState("");
  const [forgotError, setForgotError] = useState("");

  const errorCode = searchParams.get("error");
  const statusCode = searchParams.get("status");
  const banner =
    (errorCode && STATUS_MESSAGES[errorCode]) ||
    (statusCode && STATUS_MESSAGES[statusCode]) ||
    null;

  const rawNext = searchParams.get("next");
  const safeNext =
    rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
      ? rawNext
      : "/projects";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    setLoading(true);
    setError("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: email,
          password,
          rememberMe: false,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setError(
          typeof data?.error?.message === "string"
            ? data.error.message
            : "Unable to sign in. Check your details and try again.",
        );
        return;
      }

      const data = await response.json().catch(() => null);
      const user = data?.data?.user;
      if (typeof user?.id === "string" && user.id) {
        posthog.identify(user.id, {
          ...(user.email ? { email: user.email } : {}),
          ...(user.username ? { username: user.username } : {}),
        });
      }

      router.push(safeNext);
      router.refresh();
    } catch {
      setError("Could not connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (forgotLoading) return;
    setForgotLoading(true);
    setForgotError("");
    setForgotMessage("");
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail.trim() }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        setForgotError(
          typeof data?.error?.message === "string"
            ? data.error.message
            : "Could not send reset email.",
        );
        return;
      }
      setForgotMessage(
        "If an account exists for that email, a password reset link has been sent.",
      );
    } catch {
      setForgotError("Could not connect. Please try again.");
    } finally {
      setForgotLoading(false);
    }
  }

  return (
    <section
      aria-labelledby="login-heading"
      className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center"
    >
      <h1
        id="login-heading"
        className={`${heroFont.className} text-center text-4xl font-bold tracking-tight text-secondary sm:text-5xl`}
      >
        Sign in to <span className="text-primary">Score</span>Control.
      </h1>

      {banner && (
        <div
          role="status"
          className={`mt-4 w-full max-w-md rounded-lg border px-4 py-3 text-center text-sm ${
            banner.tone === "error"
              ? "border-[var(--del)]/30 bg-[var(--del-bg)] text-[var(--del)]"
              : "border-[var(--add)]/30 bg-[var(--add-bg)] text-[var(--add)]"
          }`}
        >
          {banner.text}
        </div>
      )}

      <div className="mt-8 flex w-full justify-center sm:mt-10">
        <div className="w-full max-w-[380px] rounded-3xl bg-white px-6 py-8 text-[#1f2328] shadow-[0_16px_32px_rgba(0,0,0,0.22)] sm:px-8 sm:py-10">
          {!forgotOpen ? (
            <form onSubmit={handleSubmit} aria-busy={loading} className="space-y-5">
              <div>
                <label htmlFor="email" className="mb-2 block text-sm font-medium">
                  Username or email address
                </label>
                <input
                  id="email"
                  name="identifier"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/25"
                />
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="password" className="text-sm font-medium">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotEmail(email.includes("@") ? email : "");
                      setForgotMessage("");
                      setForgotError("");
                      setForgotOpen(true);
                    }}
                    className="rounded text-xs text-secondary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    Forgot password?
                  </button>
                </div>

                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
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
                className="h-11 w-full rounded-lg bg-secondary text-base font-semibold text-white transition hover:bg-secondary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary disabled:cursor-wait disabled:opacity-60"
              >
                {loading ? "Signing in..." : "Sign In"}
              </button>

              <div className="flex items-center gap-3 text-xs text-gray-400">
                <span className="h-px flex-1 bg-gray-200" />
                <span>or</span>
                <span className="h-px flex-1 bg-gray-200" />
              </div>

              <a
                href="/api/auth/oauth/google"
                className="flex h-11 w-full items-center justify-center rounded-lg border border-gray-300 bg-white text-sm font-medium text-[#1f2328] transition hover:bg-gray-50"
              >
                Continue with Google
              </a>

              <p className="text-center text-xs leading-6">
                New to ScoreControl?{" "}
                <Link
                  href="/signup"
                  className="text-secondary underline underline-offset-2"
                >
                  Create an account
                </Link>
              </p>
            </form>
          ) : (
            <form onSubmit={handleForgotSubmit} className="space-y-5">
              <div>
                <h2 className="text-xl font-bold text-[#1f2328]">
                  Reset password
                </h2>
                <p className="mt-1 text-xs text-gray-600">
                  Enter your account email and we&apos;ll send a reset link.
                </p>
              </div>
              <div>
                <label
                  htmlFor="forgot-email"
                  className="mb-2 block text-sm font-medium"
                >
                  Email address
                </label>
                <input
                  id="forgot-email"
                  type="email"
                  required
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  className="h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-base outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/25"
                />
              </div>
              {forgotError && (
                <p role="alert" className="text-sm text-red-600">
                  {forgotError}
                </p>
              )}
              {forgotMessage && (
                <p role="status" className="text-sm text-green-700">
                  {forgotMessage}
                </p>
              )}
              <button
                type="submit"
                disabled={forgotLoading}
                className="h-11 w-full rounded-lg bg-secondary text-sm font-semibold text-white transition hover:bg-secondary/90 disabled:opacity-60"
              >
                {forgotLoading ? "Sending..." : "Send Reset Link"}
              </button>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                className="w-full text-center text-xs text-secondary hover:underline"
              >
                Back to Sign In
              </button>
            </form>
          )}
        </div>
      </div>

      <footer className="mt-10 flex items-center justify-center gap-4 text-sm font-semibold text-secondary sm:gap-6">
        <Link href="/" className="hover:underline">
          Home
        </Link>
        <span aria-hidden="true">|</span>
        <Link href="/signup" className="hover:underline">
          Create Account
        </Link>
      </footer>
    </section>
  );
}

export default function LoginPage() {
  return (
    <SiteLayout padded={false}>
      <div className="relative isolate flex min-h-[calc(100vh-5rem)] flex-col overflow-hidden bg-[var(--bg)] px-4 py-10 sm:px-6 sm:py-12">
        <InteractiveStaffBackground variant="hero" mode="fill" />
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </div>
    </SiteLayout>
  );
}
