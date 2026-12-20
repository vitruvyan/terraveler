"use client";
import Link from "next/link";
import { useId, useState, type MouseEvent, type ReactNode } from "react";
import AccountPanel from "@/components/AccountPanel";
import Icon from "@/components/Icon";
import Mark from "@/components/Mark";
import { useEscape } from "@/lib/escape";
import { DESK_PLACES, RAIL_PLACES, deskHref, deskPlace, deskShow, type DeskPlace, type DeskWaiting } from "@/lib/deskPlaces";
import "./AdminNavigation.css";
import "./DeskHome.css";

/* The Desk's frame: a thin bar, a rail of five places, and one row of filters
   inside the place you are in. It replaced the site header, a sidebar, a row
   of pages and the filters each page drew for itself, four ways to move where
   two are enough. The addresses live in lib/deskPlaces; nothing here spells one. */

export type { DeskPlace };
export type Waiting = DeskWaiting;

/** The bar over every Desk page: the wordmark leads back to the atlas, "Desk" to Today, then the account. */
export function DeskBar({ menu }: { menu?: { open: boolean; controls: string; toggle: () => void } }) {
  const [acct, setAcct] = useState(false);
  return <header className="desk-bar">
    <Link href="/" className="wordmark sh-wordmark brand-lockup" aria-label="Terraveler, back to the atlas"><Mark />Terraveler</Link>
    <a className="desk-bar-name" href={deskHref("today")}>Desk</a>
    <div className="desk-bar-end">
      <div className="acct-anchor">
        <button className="tr-btn sh-acct" type="button" onClick={() => setAcct((open) => !open)} title="Account" aria-label="Account" aria-expanded={acct}>
          <Icon name="morion" size={23} />
        </button>
        <AccountPanel open={acct} onClose={() => setAcct(false)} />
      </div>
      {menu && <button className="tr-btn desk-bar-menu" type="button" onClick={menu.toggle} title="Desk menu"
        aria-label={menu.open ? "Close the Desk menu" : "Open the Desk menu"} aria-expanded={menu.open} aria-controls={menu.controls}>
        <Icon name={menu.open ? "close" : "menu"} size={19} />
      </button>}
    </div>
  </header>;
}

/** The five places, and Settings at the foot. */
export function DeskRailNav({ active, waiting = {}, open = true, id }: { active: DeskPlace; waiting?: Waiting; open?: boolean; id?: string }) {
  return <nav className="admin-navigation desk-rail" aria-label="Desk" data-mobile-open={open} id={id}>
    <div className="admin-nav-scroll">
      <div className="admin-nav-group">{RAIL_PLACES.map((place) => {
        const n = waiting[place.id] ?? 0;
        return <a key={place.id} href={deskHref(place.id)} title={place.question} aria-current={active === place.id ? "true" : undefined}
          aria-label={n ? `${place.label}, ${n} waiting for you` : place.label}>
          <Icon name={place.icon} /><span className="admin-nav-label">{place.label}</span>{n > 0 && <span className="desk-rail-count" aria-hidden="true">{n}</span>}
        </a>;
      })}</div>
      <a className="desk-rail-foot" href={deskHref("settings")} aria-current={active === "settings" ? "true" : undefined}>Settings</a>
    </div>
  </nav>;
}

/** The one row of filters of a place. The first is the place itself; a figure is printed only where it is given. */
export function DeskFilters({ place, show, counts = {}, onShow }: {
  place: DeskPlace;
  show?: string;
  counts?: Record<string, number>;
  /** Changing the filter without leaving the page. Without it the filters are plain links. */
  onShow?: (show: string) => void;
}) {
  const entry = deskPlace(place);
  const current = deskShow(place, show);
  if (!entry || entry.filters.length < 2) return null;
  const go = (next: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onShow || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onShow(next);
  };
  return <nav className="desk-filters" aria-label={`${entry.label}: ${entry.question}`}>
    {entry.filters.map((f) => {
      const n = counts[f.show] ?? 0;
      return <a key={f.show} href={deskHref(place, f.show)} data-aside={f.aside || undefined} aria-current={f.show === current ? "page" : undefined}
        aria-label={n ? `${f.label}, ${n}` : undefined} onClick={go(f.show)}>
        {f.label}{n > 0 && <b aria-hidden="true">{n}</b>}
      </a>;
    })}
  </nav>;
}

export default function DeskRail({ active, show, waiting, counts, onShow, children }: {
  active: DeskPlace;
  /** The filter in force, to mark it in the row. */
  show?: string;
  waiting?: Waiting;
  /** Figures for the filters, by ?show= value. */
  counts?: Record<string, number>;
  onShow?: (show: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  useEscape(open, () => setOpen(false));
  return <>
    <DeskBar menu={{ open, controls: menuId, toggle: () => setOpen((o) => !o) }} />
    <div className="admin-shell">
      <DeskRailNav active={active} waiting={waiting} open={open} id={menuId} />
      <div className="admin-body">
        <DeskFilters place={active} show={show} counts={counts} onShow={onShow} />
        {children}
      </div>
    </div>
  </>;
}

/** Every place, for the pages that list them (the specimen). */
export { DESK_PLACES };
