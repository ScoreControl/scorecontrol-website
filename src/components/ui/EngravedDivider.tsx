export default function EngravedDivider({
  label = "Fine",
  className = "",
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`flex items-center justify-center gap-4 text-[var(--ink-3)] ${className}`.trim()}
    >
      <span className="h-px flex-1 max-w-[120px] bg-[var(--line)]" />
      <span className="inline-flex items-center gap-2.5">
        <svg viewBox="0 0 18 18" className="h-4 w-4 text-[var(--ink-3)]">
          <line
            x1="5"
            x2="5"
            y1="2"
            y2="16"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <line
            x1="10.5"
            x2="10.5"
            y1="2"
            y2="16"
            stroke="currentColor"
            strokeWidth="2.6"
          />
        </svg>
        {label && (
          <span className="font-display text-sm italic tracking-wide text-[var(--ink-3)]">
            {label}
          </span>
        )}
      </span>
      <span className="h-px flex-1 max-w-[120px] bg-[var(--line)]" />
    </div>
  );
}
