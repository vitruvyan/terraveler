"use client";

import Icon from "@/components/Icon";
import Mark from "@/components/Mark";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import AccountPanel from "@/components/AccountPanel";
import { useEscape } from "@/lib/escape";

/* A row of plain doors on a route, with a ship at the page you are on.
 *
 * "Search" is not one of them. It was a nav item pointing at a page that was a
 * wrapper around a component; searching is an action, not a destination — it
 * opens in the bar and lands in the atlas, where the results live.
 */

/* The destinations themselves live in lib/nav, because the map's compass menu
 * offers the same doors and used to keep its own copy — which went stale
 * through two reforms without anyone noticing. */
import { ATLAS, MENU, TAGLINE, isHere, type MenuEntry } from "@/lib/nav";

/* Where the ship was on the last page, so that on the next one it sails from
   there. Every page mounts a header of its own, so the header cannot remember. */
let lastBerth: number | null = null;

/* A row under a door, told apart from the door: About and the project page
   behind it are one address and say two different things. */
const rowOf = (d: { href: string }) => `row:${d.href}`;

/** Bold, fixed site header for editorial pages. (The map page keeps its
 *  floating cartouche chrome; the account panel is shared by both.) */
export default function SiteHeader() {
  const [acct, setAcct] = useState(false);
  /* Which disclosure in the bar is open, by its href — one at a time. */
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  /* The door, or the row under one, that the mouse or the keyboard is on. */
  const [pointed, setPointed] = useState<string | null>(null);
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
  const inGroup = (e: MenuEntry) => here(e.href) || (e.under ?? []).some((start) => pathname.startsWith(start)) || (e.items ?? []).some((d) => here(d.href));

  useEffect(() => {
    if (searching) field.current?.focus();
  }, [searching]);

  useEscape(searching, () => setSearching(false));
  /* A row that goes away under the pointer sends no leave, so closing the list
     also lets go of what was pointed at. */
  const closeGroup = () => { setOpenGroup(null); setPointed(null); };
  useEscape(openGroup !== null, closeGroup);

  /* THE SHIP. It stands under the door you point at, else under the one you
     are behind, else at the mark, where a voyage sets out. The place is
     measured, because the doors are words and their widths are the font's. */
  const [stuck, setStuck] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  const told = useRef<HTMLSpanElement>(null);
  const entry = MENU.find((e) => inGroup(e));
  const atHref = pointed ?? openGroup ?? entry?.href;
  const door = MENU.find((e) => e.href === atHref || e.items?.some((d) => rowOf(d) === atHref));
  /* A page behind About says its own sentence; a room of the Chartroom has none
     and says the Chartroom's. */
  const page = pointed || openGroup ? undefined : entry?.items?.find((d) => here(d.href));
  const sentence = searching ? TAGLINE : door?.items?.find((d) => rowOf(d) === pointed)?.told ?? page?.told ?? door?.told ?? TAGLINE;
  const berth = searching ? undefined : door?.href;

  useLayoutEffect(() => {
    const header = bar.current;
    if (!header) return;
    const place = () => {
      const target = header.querySelector(berth ? `[data-door="${berth}"]` : ".sh-brand .brand-mark");
      if (!target || !told.current) return;
      const box = target.getBoundingClientRect();
      const frame = header.getBoundingClientRect();
      const x = box.left - frame.left + box.width / 2;
      const inner = header.querySelector(".sh-inner")!;
      const edge = parseFloat(getComputedStyle(inner).paddingLeft);
      const left = inner.getBoundingClientRect().left - frame.left + edge;
      const right = frame.width - left;
      const width = told.current.offsetWidth;
      const phone = document.documentElement.getAttribute("data-layout") === "phone";
      const at = phone ? left : Math.max(left, Math.min(x - width / 2, right - width));
      header.style.setProperty("--ship-x", `${x}px`);
      header.style.setProperty("--told-x", `${at}px`);
      lastBerth = x;
    };
    if (!header.hasAttribute("data-placed") && lastBerth !== null) {
      header.style.setProperty("--ship-x", `${lastBerth}px`);
      header.setAttribute("data-under-way", "");
      header.getBoundingClientRect();
    }
    place();
    header.setAttribute("data-placed", "");
    /* Under way only from the second placing: the first is a berth, not a passage. */
    const frame = requestAnimationFrame(() => header.setAttribute("data-under-way", ""));
    const watch = new ResizeObserver(place);
    watch.observe(header);
    header.querySelectorAll("[data-door]").forEach((el) => watch.observe(el));
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [berth, sentence]);

  /* Watched rather than read off a scroll position, because on these pages it is
     the body that scrolls and not the window. */
  useEffect(() => {
    if (!top.current) return;
    const watch = new IntersectionObserver(([e]) => setStuck(!e.isIntersecting));
    watch.observe(top.current);
    return () => watch.disconnect();
  }, []);

  /* A mouse points and a finger does not: Android sends an enter on tap and no
     leave after it, so a hover handler there would latch. */
  const pointing = (href: string) => ({
    onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === "mouse") setPointed(href); },
    onPointerLeave: () => setPointed(null),
    /* Tabbing on to another door closes the list: it hangs from the ship. */
    onFocus: () => { setPointed(href); setOpenGroup((g) => (g === href || href.startsWith("row:") ? g : null)); },
    onBlur: () => setPointed(null),
    "aria-describedby": pointed === href ? "sh-told" : undefined,
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const term = q.trim();
    /* Searching is an action; the atlas is where it lands. */
    router.push(term ? `${ATLAS.href}?q=${encodeURIComponent(term)}` : ATLAS.href);
    setSearching(false);
  }

  return (
    <>
    <div ref={top} className="sh-top" aria-hidden="true" />
    <header
      ref={bar}
      className="site-header"
      data-stuck={stuck || undefined}
      data-pointed={pointed || openGroup ? "" : undefined}
    >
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
            {MENU.map((e) => {
              const words = e.short
                ? <>{e.short}<span className="sh-rest">{e.label.slice(e.short.length)}</span></>
                : e.label;
              const shared = {
                className: e.action ? "sh-door is-action" : "sh-door",
                "data-door": e.href,
                "aria-current": inGroup(e) ? ("page" as const) : undefined,
                ...pointing(e.href),
              };
              if (!e.disclosure || !e.items) return <Link key={e.href} href={e.href} {...shared}>{words}</Link>;
              const open = openGroup === e.href;
              return (
                <span key={e.href}>
                  <button type="button" {...shared} aria-expanded={open} onClick={() => (open ? closeGroup() : setOpenGroup(e.href))}>
                    {words}
                  </button>
                  {open && (
                    <>
                      <button className="acct-dismiss" onClick={closeGroup} aria-label="Close" tabIndex={-1} />
                      <span className="sh-submenu">
                        {e.items.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            aria-current={here(link.href) ? "page" : undefined}
                            onClick={closeGroup}
                            {...pointing(rowOf(link))}
                          >
                            {link.label}
                          </Link>
                        ))}
                      </span>
                    </>
                  )}
                </span>
              );
            })}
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

      <span className="sh-route" aria-hidden="true"><i className="sh-sailed" /><i className="sh-ship" /></span>
      <p className="sh-told" id="sh-told"><span ref={told}>{sentence}</span></p>
    </header>
    </>
  );
}
