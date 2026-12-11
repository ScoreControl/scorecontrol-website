"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

export type FeedbackKind = "FEEDBACK" | "DIFF_ISSUE" | "MERGE_ISSUE";
export type FeedbackCategory = "bug" | "friction" | "feature" | "other";

export type OpenFeedbackOptions = {
  kind?: FeedbackKind;
  category?: FeedbackCategory;
  projectId?: string;
  commitHash?: string;
  baseCommitHash?: string;
  pullNumber?: number;
  measure?: string;
  staff?: string;
  context?: Record<string, unknown>;
};

type FeedbackContextValue = {
  openFeedback: (opts?: OpenFeedbackOptions) => void;
};

const FeedbackContext = createContext<FeedbackContextValue>({
  openFeedback: () => {},
});

export function useFeedbackModal() {
  return useContext(FeedbackContext);
}

const CATEGORIES: { value: FeedbackCategory; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "friction", label: "Rough edge" },
  { value: "feature", label: "Feature request" },
  { value: "other", label: "Other" },
];

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<OpenFeedbackOptions>({});
  const [category, setCategory] = useState<FeedbackCategory>("friction");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const titleId = useId();
  const descId = useId();
  const messageId = useId();

  const close = useCallback(() => {
    setOpen(false);
    setSubmitting(false);
    setError(null);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && typeof opener.focus === "function") {
      requestAnimationFrame(() => opener.focus());
    }
  }, []);

  const openFeedback = useCallback((opts: OpenFeedbackOptions = {}) => {
    openerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setOptions(opts);
    setCategory(
      opts.category ?? (opts.kind && opts.kind !== "FEEDBACK" ? "bug" : "friction"),
    );
    setMessage("");
    setError(null);
    setSubmitted(false);
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  const kind: FeedbackKind = options.kind ?? "FEEDBACK";
  const isIssueReport = kind === "DIFF_ISSUE" || kind === "MERGE_ISSUE";

  const contextChips: string[] = [];
  if (options.pullNumber) contextChips.push(`PR #${options.pullNumber}`);
  if (options.commitHash) contextChips.push(`Commit ${options.commitHash.slice(0, 7)}`);
  if (options.baseCommitHash) contextChips.push(`vs ${options.baseCommitHash.slice(0, 7)}`);
  if (options.measure) contextChips.push(`Bar ${options.measure}`);
  if (options.staff) contextChips.push(`Staff ${options.staff}`);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError("Please share at least a few words so we know what to look at.");
      textareaRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind,
          category: isIssueReport ? "bug" : category,
          message: trimmed,
          pageUrl: typeof window !== "undefined" ? window.location.pathname + window.location.search : undefined,
          projectId: options.projectId,
          commitHash: options.commitHash,
          baseCommitHash: options.baseCommitHash,
          pullNumber: options.pullNumber,
          measure: options.measure,
          staff: options.staff,
          context: options.context,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message || "Could not send feedback right now.");
      }
      setSubmitted(true);
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send feedback right now.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <FeedbackContext.Provider value={{ openFeedback }}>
      {children}

      {/* Always-accessible floating feedback trigger reachable on every page */}
      <button
        type="button"
        onClick={() => openFeedback({ kind: "FEEDBACK" })}
        aria-label="Open site feedback form"
        className="fixed right-4 bottom-4 z-40 inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-white/95 px-3.5 py-2 text-xs font-semibold text-secondary shadow-md backdrop-blur transition hover:border-secondary hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="currentColor"
          className="h-3.5 w-3.5"
        >
          <path
            fillRule="evenodd"
            d="M3.43 2.524A41.29 41.29 0 0 1 10 2c2.236 0 4.43.18 6.57.524 1.437.231 2.43 1.49 2.43 2.902v5.148c0 1.413-.993 2.67-2.43 2.902a41.102 41.102 0 0 1-3.55.414c-.28.02-.521.18-.643.413l-1.712 3.293a.75.75 0 0 1-1.33 0l-1.713-3.293a.783.783 0 0 0-.642-.413 41.108 41.108 0 0 1-3.55-.414C1.993 13.245 1 11.986 1 10.574V5.426c0-1.413.993-2.67 2.43-2.902Z"
            clipRule="evenodd"
          />
        </svg>
        <span>Feedback</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descId}
            className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-white p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={titleId} className="text-lg font-bold text-[var(--ink)]">
                  {kind === "MERGE_ISSUE"
                    ? "Report merge issue"
                    : kind === "DIFF_ISSUE"
                      ? "Report diff issue"
                      : "Send feedback"}
                </h2>
                <p id={descId} className="mt-1 text-xs text-[var(--ink-2)]">
                  {isIssueReport
                    ? "We automatically attach the exact commit/PR and bar details so we can reproduce this quickly."
                    : "Spot a bug, rough edge, or missing feature? Let us know from any page."}
                </p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close feedback dialog"
                className="rounded-md p-1 text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
              >
                <span aria-hidden="true" className="block text-base leading-none">
                  ✕
                </span>
              </button>
            </div>

            {contextChips.length > 0 && (
              <div
                aria-label="Attached context"
                className="mt-3 flex flex-wrap gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 font-mono text-[11px] text-secondary"
              >
                {contextChips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded bg-white px-2 py-0.5 ring-1 ring-[var(--line)]"
                  >
                    {chip}
                  </span>
                ))}
              </div>
            )}

            {submitted ? (
              <div role="status" aria-live="polite" className="mt-5 space-y-4">
                <div className="rounded-lg border border-[var(--add)]/30 bg-[var(--add-bg)] p-3.5 text-sm text-[var(--add)]">
                  Thanks—your {isIssueReport ? "issue report" : "feedback"} has been recorded.
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-md bg-secondary px-4 py-2 text-xs font-semibold text-white hover:bg-secondary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                {!isIssueReport && (
                  <fieldset>
                    <legend className="mb-1.5 text-xs font-semibold text-[var(--ink)]">
                      Category
                    </legend>
                    <div className="flex flex-wrap gap-1.5">
                      {CATEGORIES.map((item) => {
                        const active = category === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setCategory(item.value)}
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary ${
                              active
                                ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                                : "border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-primary"
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                <div>
                  <label
                    htmlFor={messageId}
                    className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
                  >
                    {isIssueReport
                      ? "What looked wrong?"
                      : "What happened or what would help?"}
                  </label>
                  <textarea
                    ref={textareaRef}
                    id={messageId}
                    rows={4}
                    required
                    maxLength={2000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder={
                      isIssueReport
                        ? "e.g. Bar 12 marked the whole chord changed when only the alto note moved..."
                        : "Tell us what felt confusing, broken, or worth building next..."
                    }
                    className="w-full rounded-lg border border-[var(--line)] bg-white p-2.5 text-sm text-[var(--ink)] outline-none focus:border-secondary focus:ring-2 focus:ring-secondary/20"
                  />
                </div>

                {error && (
                  <p
                    role="alert"
                    aria-live="assertive"
                    className="text-xs font-medium text-[var(--del)]"
                  >
                    {error}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-md border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-medium text-[var(--ink-2)] hover:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-md bg-secondary px-4 py-2 text-xs font-semibold text-white hover:bg-secondary/90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
                  >
                    {submitting
                      ? "Sending..."
                      : isIssueReport
                        ? "Send issue report"
                        : "Send feedback"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

export function FooterFeedbackButton() {
  const { openFeedback } = useFeedbackModal();
  return (
    <button
      type="button"
      onClick={() => openFeedback({ kind: "FEEDBACK" })}
      className="hover:text-secondary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-secondary"
    >
      Send Feedback
    </button>
  );
}
