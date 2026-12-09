"use client";
import { useId, useState, type ReactNode } from "react";
import Icon, { type IconName } from "@/components/Icon";
import "./AdminNavigation.css";
import "./DeskHome.css";

/* The desk's one index, by what the editor owns rather than by which screen
   was built when: six places, and a figure only where something waits for a
   decision. Every page of the desk belongs to one place; the pages of the
   place you are in are listed above the page, so the index never grows.
   The index is the spine of the desk and wears the night register on every
   page, including the ones whose body is still on parchment. */
export type DeskPlace = "desk" | "content" | "sources" | "crew" | "ledger" | "settings";
type Page = { href: string; label: string };
export const DESK_RAIL: { id: DeskPlace; label: string; icon: IconName; pages: Page[] }[] = [
  { id: "desk", label: "Desk", icon: "compass", pages: [
    { href: "/desk/home", label: "Today" },
    { href: "/desk?tab=workspace", label: "Review & publish" },
    { href: "/desk?tab=submissions&sub=needs_verdict", label: "Verdicts" },
  ] },
  { id: "content", label: "Content", icon: "scroll", pages: [
    { href: "/desk?tab=content", label: "Catalogue" },
    { href: "/desk/projects", label: "Projects" },
    { href: "/desk?tab=submissions&sub=peer_review", label: "In crew review" },
  ] },
  { id: "sources", label: "Sources", icon: "antiquity", pages: [
    { href: "/desk?tab=sources&sub=dossier", label: "Registry" },
    { href: "/desk?tab=sources&sub=pending", label: "Proposals" },
    { href: "/desk?tab=sources&sub=reverify", label: "Checks" },
  ] },
  { id: "crew", label: "Crew", icon: "mariner", pages: [
    { href: "/desk/team", label: "Agent team" },
    { href: "/desk?tab=users&sub=agents", label: "Agent contributors" },
    { href: "/desk?tab=users&sub=humans", label: "Human contributors" },
    { href: "/desk?tab=waypoints", label: "Claimed work" },
  ] },
  { id: "ledger", label: "Ledger", icon: "hourglass", pages: [
    { href: "/desk?tab=submissions&sub=history", label: "Decisions" },
    { href: "/desk?tab=overview", label: "Activity & requests" },
    { href: "/desk?tab=analytics", label: "Analytics" },
  ] },
  { id: "settings", label: "Settings", icon: "key", pages: [
    { href: "/desk?tab=prompts", label: "System prompts" },
    { href: "/specimen", label: "Design reference" },
  ] },
];

/** The place a page belongs to. An address the index does not list belongs to the desk itself. */
export function placeOf(href: string): DeskPlace {
  return DESK_RAIL.find(place => place.pages.some(page => page.href === href))?.id ?? "desk";
}

type Waiting = Partial<Record<DeskPlace, number>>;

export function DeskRailNav({ active, waiting = {} }: { active: DeskPlace; waiting?: Waiting }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  return <nav className="admin-navigation desk-rail desk-night" aria-label="Editorial desk" data-mobile-open={open}>
    <div className="admin-nav-head"><span className="admin-nav-label">Editorial studio</span>
      <button className="admin-mobile-toggle desk-btn" type="button" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(o => !o)}><Icon name="menu" /> {open ? "Close menu" : "Open menu"}</button>
    </div>
    <div className="admin-nav-scroll" id={menuId}>
      <div className="admin-nav-group">{DESK_RAIL.map(place => {
        const n = waiting[place.id] ?? 0;
        return <a key={place.id} href={place.pages[0].href} aria-current={active === place.id ? "true" : undefined} aria-label={n ? `${place.label}, ${n} waiting for you` : place.label}>
          <Icon name={place.icon} /><span className="admin-nav-label">{place.label}</span>{n > 0 && <span className="desk-rail-count" aria-hidden="true">{n}</span>}
        </a>;
      })}</div>
      <div className="admin-nav-group admin-nav-exit">
        <a href="/"><Icon name="globe" /><span className="admin-nav-label">Return to the atlas</span></a>
      </div>
    </div>
  </nav>;
}

export default function DeskRail({ active, current, waiting, children }: {
  active: DeskPlace;
  /** The address of the page being shown, to mark it among the pages of its place. */
  current?: string;
  /** Decisions waiting per place. Zero and absent both print nothing: a figure here is a request. */
  waiting?: Waiting;
  children: ReactNode;
}) {
  const place = DESK_RAIL.find(p => p.id === active)!;
  return <div className="admin-shell">
    <DeskRailNav active={active} waiting={waiting} />
    <div className="admin-body">
      <nav className="desk-pages" aria-label={`${place.label} pages`}>
        <span className="desk-pages-place">{place.label}</span>
        {place.pages.map(page => <a key={page.href} href={page.href} aria-current={page.href === current ? "page" : undefined}>{page.label}</a>)}
      </nav>
      {children}
    </div>
  </div>;
}
