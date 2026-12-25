"use client";

import Icon from "@/components/Icon";
import Mark from "@/components/Mark";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import { useEscape } from "@/lib/escape";

/* Seven links, presented identically, were three different kinds of thing:
 *
 *   the atlas          — what the site IS
 *   taking part        — The Chartroom, The crew
 *   about the project  — About, How it works, The Magna Carta
 *
 * Flattened into one row they read as seven equally likely destinations, which
 * is true of none of them: the project pages are read once, the atlas is read
 * every visit. And nothing said where you were.
 *
 * "Search" was a nav item pointing at a page that was a wrapper around a
 * component. Searching is an action, not a destination — it opens in the bar
 * and lands in the atlas, where the results live.
 */

/* The destinations themselves live in lib/nav, because the map's compass menu
 * offers the same doors and used to keep its own copy — which went stale
 * through two reforms without anyone noticing. */
import { ATLAS, MENU, isHere, type MenuEntry } from "@/lib/nav";

/** Bold, fixed site header for editorial pages. (The map page keeps its
 *  floating cartouche chrome; the account panel is shared by both.) */
export default function SiteHeader() {
  const [acct, setAcct] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  /* Which disclosure in the bar is open, by its href — one at a time. */
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const field = useRef<HTMLInputElement>(null);

  /* The Chartroom's rooms are addressed by query. Read it after mount rather
     than through useSearchParams, which would force every static page that
     carries this header out of static rendering. */
  const [search, setSearch] = useState("");
  useEffect(() => { setSearch(window.location.search); }, [pathname]);
  const here = (href: string) => isHere(href, pathname, search);
  /* A group is current when you are on its door or on any page behind it. */
  const inGroup = (e: MenuEntry) => here(e.href) || (e.items ?? []).some((d) => here(d.href));

  useEffect(() => {
    if (searching) field.current?.focus();
  }, [searching]);

  useEscape(searching, () => setSearching(false));
  useEscape(openGroup !== null, () => setOpenGroup(null));
  useEscape(menuOpen, () => setMenuOpen(false));

  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [menuOpen]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const term = q.trim();
    /* Searching is an action; the atlas is where it lands. */
    router.push(term ? `${ATLAS.href}?q=${encodeURIComponent(term)}` : ATLAS.href);
    setSearching(false);
  }

  return (
    <header className="site-header">
      {/* The head band: what the atlas is and on what terms, said once, in ink.
          It scrolls away; the row under it is what stays. */}
      <div className="sh-band">
        <div className="sh-band-inner">
          <span className="sh-tagline">History, mapped by humans and agents.</span>
          <span className="sh-terms">Public-domain sources · CC BY-SA</span>
        </div>
      </div>
      <div className="sh-inner">
        <div className="sh-brand">
          <Link href="/" className="wordmark sh-wordmark brand-lockup"><Mark />Terraveler</Link>
        </div>

        {searching ? (
          <form className="sh-search" onSubmit={submit} role="search">
            <Icon name="lens" size={17} />
            <input
              ref={field}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onBlur={() => { if (!q.trim()) setSearching(false); }}
              placeholder="A voyage, a navigator, a landfall…"
              aria-label="Search the atlas"
            />
            <button
              type="button"
              className="sh-search-close"
              onClick={() => setSearching(false)}
              aria-label="Close search"
            >
              <Icon name="close" size={15} />
            </button>
          </form>
        ) : (
          <nav className="sh-nav" aria-label="Primary navigation">
            {MENU.map((entry) =>
              entry.disclosure && entry.items ? (
                <span className="sh-disclosure" key={entry.href}>
                  <button
                    type="button"
                    className="sh-nav-btn"
                    aria-expanded={openGroup === entry.href}
                    aria-current={inGroup(entry) ? "page" : undefined}
                    onClick={() => setOpenGroup((g) => (g === entry.href ? null : entry.href))}
                  >
                    {entry.label}
                  </button>
                  {openGroup === entry.href && (
                    <>
                      <button
                        className="acct-dismiss"
                        onClick={() => setOpenGroup(null)}
                        aria-label="Close"
                        tabIndex={-1}
                      />
                      <span className="sh-submenu">
                        {entry.items.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            aria-current={here(link.href) ? "page" : undefined}
                            onClick={() => setOpenGroup(null)}
                          >
                            {link.label}
                          </Link>
                        ))}
                      </span>
                    </>
                  )}
                </span>
              ) : (
                <Link key={entry.href} href={entry.href} aria-current={inGroup(entry) ? "page" : undefined}>
                  {entry.label}
                  {entry.descriptor && <span className="nav-desc">{entry.descriptor}</span>}
                </Link>
              ),
            )}
          </nav>
        )}

        <div className="sh-actions">
          {!searching && (
            <button
              className="tr-btn sh-search-open"
              onClick={() => setSearching(true)}
              title="Search the atlas"
              aria-label="Search the atlas"
            >
              <Icon name="lens" size={18} />
            </button>
          )}
          <button
            className="tr-btn sh-menu-toggle"
            onClick={() => setMenuOpen((open) => !open)}
            title="Menu"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="site-mobile-nav"
          >
            <Icon name={menuOpen ? "close" : "menu"} size={19} />
          </button>
          <div className="acct-anchor">
            <button
              className="tr-btn sh-acct"
              onClick={() => setAcct((open) => !open)}
              title="Account"
              aria-label="Account"
              aria-expanded={acct}
            >
              <Icon name="morion" size={23} />
            </button>
            <AccountPanel open={acct} onClose={() => setAcct(false)} />
          </div>
        </div>
      </div>

      {menuOpen && (
        <nav id="site-mobile-nav" className="sh-mobile-menu" aria-label="Primary navigation">
          {MENU.map((entry) => (
            <div key={entry.href} className="sh-mobile-group">
              <Link
                href={entry.href}
                aria-current={here(entry.href) ? "page" : undefined}
                onClick={() => setMenuOpen(false)}
              >
                {entry.label}
                {entry.descriptor && <span className="nav-desc">{entry.descriptor}</span>}
              </Link>
              {entry.items
                ?.filter((d) => d.href !== entry.href)
                .map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="sh-mobile-sub"
                    aria-current={here(link.href) ? "page" : undefined}
                    onClick={() => setMenuOpen(false)}
                  >
                    {link.label}
                  </Link>
                ))}
            </div>
          ))}
        </nav>
      )}
    </header>
  );
}
