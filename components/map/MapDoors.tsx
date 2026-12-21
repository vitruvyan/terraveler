"use client";

import { useState } from "react";
import { useEscape } from "@/lib/escape";
import Icon from "@/components/Icon";
import AccountPanel from "@/components/AccountPanel";
import { MENU } from "@/lib/nav";

/* THE DOORS — the top-right cluster: the compass menu and the account.
 *
 * The second class of map chrome. A door takes you elsewhere, and every door
 * is the same dark material, round where it carries only an icon. Where they
 * lead is not a property of the map, so the list comes from lib/nav rather
 * than being spelled here — it was spelled here twice, once per experience,
 * and both copies went stale: the menu still offered /search after the
 * navigation reform removed it, and never gained /crew after the watch bill
 * shipped.
 *
 * The open/closed state is owned here because nothing outside the cluster ever
 * read it. The atlas door is not in this cluster — it belongs to the imprint,
 * where it says what you are looking at.
 */
export default function MapDoors({ contextLink }: { contextLink?: { href: string; label: string } }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [acctOpen, setAcctOpen] = useState(false);

  /* Two doors, one cluster, and only one of them had been taught how to be a
     popover. The account panel dismisses on a tap outside, closes on Escape
     and points at the button it came from; the menu did none of the three. It
     closed only on a tap INSIDE itself, which on a phone meant it sat over the
     map until you happened to hit it — and a reader who taps the map to get
     rid of something and watches it stay has learnt the wrong thing about the
     whole surface. The pattern is not reinvented here, it is the same one. */
  useEscape(menuOpen, () => setMenuOpen(false), 2);

  return (
    <div className="tr-cluster">
      <div style={{ position: "relative" }}>
        <button
          className="tr-btn"
          onClick={() => setMenuOpen((m) => !m)}
          aria-label="Menu"
          aria-expanded={menuOpen}
          title="Menu"
        >
          <Icon name="menu" size={19} />
        </button>
        {menuOpen && (
          <>
            <button
              type="button"
              className="acct-dismiss"
              onClick={() => setMenuOpen(false)}
              aria-label="Close menu"
              tabIndex={-1}
            />
            <div className="tr-menu" onClick={() => setMenuOpen(false)}>
            {contextLink && <a href={contextLink.href}>{contextLink.label}</a>}
            {/* The same four entries as the header, in the same order, with
                the pages behind each group set beneath it — the map menu has
                the room the header bar does not. */}
            {MENU.map((entry) => (
              <div key={entry.href} className="tr-menu-group">
                <a href={entry.href}>
                  {entry.label}
                  {entry.descriptor && <span className="nav-desc">{entry.descriptor}</span>}
                </a>
                {entry.items
                  ?.filter((d) => d.href !== entry.href)
                  .map((d) => (
                    <a key={d.href} href={d.href} className="tr-menu-sub">
                      {d.label}
                    </a>
                  ))}
              </div>
            ))}
            <div className="tr-menu-foot">
              Terraveler — a Vitruvyan EOOD company
              <br />
              <a href="mailto:dbaldoni@gmail.com">contact</a> ·{" "}
              <a href="https://vitruvyan.com" target="_blank" rel="noreferrer">
                vitruvyan.com
              </a>
            </div>
            </div>
          </>
        )}
      </div>
      <div className="acct-anchor">
        <button
          className="tr-btn"
          onClick={() => setAcctOpen((open) => !open)}
          title="Account"
          aria-label="Account"
          aria-expanded={acctOpen}
        >
          <Icon name="morion" size={23} />
        </button>
        <AccountPanel open={acctOpen} onClose={() => setAcctOpen(false)} />
      </div>
    </div>
  );
}
