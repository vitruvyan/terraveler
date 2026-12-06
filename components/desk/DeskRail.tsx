"use client";
import { useId, useState, type ReactNode } from "react";
import Icon, { type IconName } from "@/components/Icon";
import "./AdminNavigation.css";
import "./DeskHome.css";

/* The desk's index, by what the editor owns rather than by which screen was
   built when: five places, and a figure only where something waits for a
   decision. A proposal: the production sidebar is AdminNavigation. */
export type DeskPlace = "desk" | "content" | "sources" | "crew" | "ledger";
export const DESK_RAIL: { id: DeskPlace; href: string; label: string; icon: IconName }[] = [
  { id: "desk", href: "/desk", label: "Desk", icon: "compass" },
  { id: "content", href: "/desk?tab=content", label: "Content", icon: "scroll" },
  { id: "sources", href: "/desk?tab=sources&sub=dossier", label: "Sources", icon: "antiquity" },
  { id: "crew", href: "/desk/team", label: "Crew", icon: "mariner" },
  { id: "ledger", href: "/desk?tab=submissions&sub=history", label: "Ledger", icon: "hourglass" },
];

export default function DeskRail({ active, waiting = {}, deskHref = "/desk", children }: {
  active: DeskPlace;
  /** Decisions waiting per place. Zero and absent both print nothing: a figure here is a request. */
  waiting?: Partial<Record<DeskPlace, number>>;
  /** Where "Desk" leads. The preview route passes its own address while the current desk still owns /desk. */
  deskHref?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  return <div className="admin-shell">
    <nav className="admin-navigation desk-rail" aria-label="Editorial desk" data-mobile-open={open}>
      <div className="admin-nav-head"><span className="admin-nav-label">Editorial studio</span>
        <button className="admin-mobile-toggle desk-btn" type="button" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(o => !o)}><Icon name="menu" /> {open ? "Close menu" : "Open menu"}</button>
      </div>
      <div className="admin-nav-scroll" id={menuId}>
        <div className="admin-nav-group">{DESK_RAIL.map(place => {
          const n = waiting[place.id] ?? 0;
          return <a key={place.id} href={place.id === "desk" ? deskHref : place.href} aria-current={active === place.id ? "page" : undefined} aria-label={n ? `${place.label}, ${n} waiting for you` : place.label}>
            <Icon name={place.icon} /><span className="admin-nav-label">{place.label}</span>{n > 0 && <span className="desk-rail-count" aria-hidden="true">{n}</span>}
          </a>;
        })}</div>
        <div className="admin-nav-group admin-nav-exit">
          <a href="/desk?tab=prompts"><Icon name="key" /><span className="admin-nav-label">Settings</span></a>
          <a href="/"><Icon name="globe" /><span className="admin-nav-label">Return to the atlas</span></a>
        </div>
      </div>
    </nav>
    <div className="admin-body">{children}</div>
  </div>;
}
