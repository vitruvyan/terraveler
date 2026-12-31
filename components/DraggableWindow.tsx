"use client";

import { useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import type { CSSProperties, PointerEvent as RPointerEvent, ReactNode } from "react";
import { useLayoutMode } from "@/lib/layout";
import { useEscape } from "@/lib/escape";

/**
 * A floating, draggable window with a title bar (minimize + close).
 * Positioned absolutely inside its nearest positioned ancestor.
 * Reuse this for every floating panel — do not hand-roll new ones.
 */
export default function DraggableWindow({
  title,
  children,
  onClose,
  width = 360,
  initial,
  phoneHeight = "half",
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  onClose?: () => void;
  width?: number;
  /** Initial anchor before any drag (e.g. { left: 14, top: 64 }). Defaults to
   *  top-right. Strings are allowed so an anchor can clamp itself — a window
   *  placed beside another needs to stop doing that before it leaves the
   *  screen, and a CSS min() does that without a resize listener. */
  initial?: {
    left?: number | string;
    top?: number | string;
    right?: number | string;
    bottom?: number | string;
  };
  /** On a phone: "half" opens as the upper half of the bottom sheet, with the
   *  map still in view above it and the instruments and timeline below;
   *  "full" opens as a page. A half sheet can always be raised to a page. */
  phoneHeight?: "half" | "full";
  /** For a panel whose body is laid out rather than poured. */
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [full, setFull] = useState(phoneHeight === "full");
  /* A new panel in the same window (another instrument) starts at the height
     its caller asked for, not at whatever the last one was raised to. */
  useEffect(() => setFull(phoneHeight === "full"), [title, phoneHeight]);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const phone = useLayoutMode() === "phone";
  /* A window that can be closed closes on Escape — the top-most one only. */
  useEscape(Boolean(onClose), onClose);

  function parentRect(): DOMRect | null {
    const parent = (ref.current?.offsetParent as HTMLElement | null) ?? null;
    return parent?.getBoundingClientRect() ?? null;
  }

  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest(".win-btn")) return; // let controls click
    if (phone) return; // phone: full-page panel, no dragging
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pr = parentRect();
    setPos({ left: rect.left - (pr?.left ?? 0), top: rect.top - (pr?.top ?? 0) });
    drag.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: RPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    const el = ref.current;
    if (!el) return;
    const pr = parentRect();
    let left = e.clientX - (pr?.left ?? 0) - drag.current.dx;
    let top = e.clientY - (pr?.top ?? 0) - drag.current.dy;
    if (pr) {
      left = Math.max(0, Math.min(left, pr.width - el.offsetWidth));
      top = Math.max(0, Math.min(top, pr.height - 36));
    }
    setPos({ left, top });
  }

  function onPointerUp(e: RPointerEvent<HTMLDivElement>) {
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  /* On a phone the window is a page, and a page is not placed: it fills the
     screen. The positioning is withheld rather than overridden, because an
     inline style beats the stylesheet and the old rule needed six !important
     to fight the very component that wrote them. Withholding is why
     useLayoutMode exists — a different tree, not a different look. */
  const style: CSSProperties = phone
    ? {}
    : pos
      ? { position: "absolute", left: pos.left, top: pos.top, width }
      : { position: "absolute", ...(initial ?? { right: 16, top: 16 }), width };

  return (
    <div
      ref={ref}
      className={`win${phone ? (full ? " is-page" : " is-sheet") : ""}${className ? ` ${className}` : ""}`}
      style={style}
    >
      <div
        className="win-bar"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <span className="win-title">{title}</span>
        <span className="win-ctrls">
          {phone && phoneHeight === "half" && (
            <button
              className="win-btn win-size"
              onClick={() => setFull((f) => !f)}
              aria-label={full ? "Show the map" : "Full screen"}
              aria-expanded={full}
            >
              <Icon name={full ? "chevron-down" : "chevron-up"} size={16} />
            </button>
          )}
          <button
            className="win-btn win-min"
            onClick={() => setMinimized((m) => !m)}
            aria-label={minimized ? "Expand" : "Minimize"}
            title={minimized ? "Expand" : "Minimize"}
          >
            {minimized ? "▢" : "–"}
          </button>
          {onClose && (
            <button className="win-btn" onClick={onClose} aria-label="Close" title="Close">
              ×
            </button>
          )}
        </span>
      </div>
      {!minimized && <div className="win-body">{children}</div>}
    </div>
  );
}
