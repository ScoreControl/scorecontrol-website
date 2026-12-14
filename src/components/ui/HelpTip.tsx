"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

type HelpTipProps = {
  /** Short accessible label describing what this help icon explains (e.g. "How bar-pinned comments work"). */
  label: string;
  /** Optional bold title shown at the top of the tooltip popover. */
  title?: string;
  /** Concise usage explanation shown in the tooltip. */
  content: string;
  /** Preferred vertical placement relative to the `?` icon. Defaults to "bottom". */
  side?: "top" | "bottom";
  className?: string;
};

const TOOLTIP_WIDTH = 264;
const VIEWPORT_MARGIN = 10;

/**
 * Subtle accessible `?` help icon with a hover/focus/click popover tooltip.
 * Renders via a portal with viewport-clamped fixed positioning so it never clips
 * inside `overflow-hidden` cards or scrollable drawers.
 */
export default function HelpTip({
  label,
  title,
  content,
  side = "bottom",
  className = "",
}: HelpTipProps) {
  const tooltipId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    actualSide: "top" | "bottom";
  } | null>(null);

  const updatePosition = useCallback(() => {
    const btn = buttonRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const estimatedHeight = 96;
    let actualSide = side;
    if (
      side === "bottom" &&
      rect.bottom + estimatedHeight + 12 > window.innerHeight &&
      rect.top > estimatedHeight + 12
    ) {
      actualSide = "top";
    } else if (
      side === "top" &&
      rect.top - estimatedHeight - 12 < 0 &&
      rect.bottom + estimatedHeight + 12 < window.innerHeight
    ) {
      actualSide = "bottom";
    }

    const centeredLeft = rect.left + rect.width / 2 - TOOLTIP_WIDTH / 2;
    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(window.innerWidth - TOOLTIP_WIDTH - VIEWPORT_MARGIN, centeredLeft),
    );
    const top = actualSide === "bottom" ? rect.bottom + 8 : rect.top - 8;

    setCoords({ top, left: clampedLeft, actualSide });
  }, [side]);

  const show = useCallback(() => {
    updatePosition();
    setOpen(true);
  }, [updatePosition]);

  const hide = useCallback(() => {
    if (!pinned) setOpen(false);
  }, [pinned]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPinned(false);
        setOpen(false);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (buttonRef.current?.contains(e.target as Node)) return;
      setPinned(false);
      setOpen(false);
    };
    const onReposition = () => updatePosition();

    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [open, updatePosition]);

  return (
    <span className={`inline-flex shrink-0 items-center ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => {
          e.stopPropagation();
          if (pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            updatePosition();
            setPinned(true);
            setOpen(true);
          }
        }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--line)] bg-white font-sans text-[10px] font-bold leading-none text-[var(--ink-3)] transition hover:border-secondary hover:bg-[var(--accent-soft)] hover:text-secondary focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/25"
      >
        ?
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: TOOLTIP_WIDTH,
              transform:
                coords.actualSide === "top" ? "translateY(-100%)" : undefined,
            }}
            className="pointer-events-none z-[70] rounded-lg border border-secondary/25 bg-[var(--ink)] px-3 py-2.5 text-left font-sans text-[11px] font-normal leading-relaxed text-white shadow-xl"
          >
            {title && (
              <div className="mb-0.5 text-[11px] font-semibold text-white">
                {title}
              </div>
            )}
            <div className="text-white/90">{content}</div>
          </div>,
          document.body,
        )}
    </span>
  );
}
