"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import Icon, { type IconName } from "@/components/Icon";
import AtlasSearch from "@/components/AtlasSearch";
import DraggableWindow from "@/components/DraggableWindow";
import { ATLAS, voyageLogPath } from "@/lib/voyages";
import { ATLAS as ATLAS_PAGE, SOLAR_SYSTEM } from "@/lib/nav";
import { IMAGINED, natureOf, naturesOnOffer, realmOf, type Nature } from "@/lib/realms";
import { listTitle, listYears } from "@/lib/atlasIndex";
import { choices, shelves, worldBySlug, type Shelf } from "@/lib/worlds";
import type { Voyage } from "@/lib/types";

const SHELF_ICON: Record<Shelf["id"], IconName> = { earth: "globe", surface: "moon", space: "orrery", imagined: "scroll" };

const counted = ({ id, count }: Shelf) => {
  const what = id === IMAGINED.id ? "map" : "voyage";
  return `${count} ${what}${count === 1 ? "" : "s"}`;
};

/* THE SWITCHER'S PANEL — "which world, which voyage?"
 *
 * It opens on the choice itself. The first version opened on the voyage already
 * on the map, then three small chips, then a search field, and the voyages came
 * last: a reader had to work down to the thing the panel is for (Davide,
 * December 2026: "readable and understandable the moment it opens").
 *
 * Now the worlds stand side by side with the voyages. A world has a drawing, a
 * count and one line that says what is in it. A voyage is one row: years, title,
 * traveller, in order of departure. The voyage on the map is marked where it
 * stands in the list, and is not printed a second time above it. A world that
 * holds a single voyage tells it, because a list of one row reads as a fault.
 *
 * Search asks every world, whichever is open: a reader who types "Moon" on an
 * Earth voyage should not be told the atlas has nothing. */
export default function AtlasBrowser({
  onClose,
  voyage,
}: {
  onClose: () => void;
  /** The voyage on the map. None on the solar system by itself, which is a map. */
  voyage?: Voyage;
}) {
  const worlds = useMemo(() => shelves(), []);
  const [activeShelf, setActiveShelf] = useState<Shelf["id"]>(() => (voyage ? realmOf(voyage).id : "space"));
  const natures = useMemo(() => naturesOnOffer(ATLAS), []);
  const [activeNature, setActiveNature] = useState<Nature | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const onActiveChange = useCallback((a: boolean) => setIsSearching(a), []);
  /* The field owns its own words, so choosing a world empties it by starting a
     new one. */
  const [search, setSearch] = useState({ run: 0, focus: false });
  const clearSearch = (focus: boolean) => setSearch((s) => ({ run: s.run + 1, focus }));

  const rows = useMemo(
    () =>
      choices(
        ATLAS.filter((v) => realmOf(v).id === activeShelf && (!activeNature || natureOf(v) === activeNature)),
        activeShelf,
      ).flatMap((g) => g.items),
    [activeShelf, activeNature],
  );
  const only = rows.length === 1 ? rows[0] : null;
  /* A painted world is a map and not a voyage: it is counted as one, opened as
     one, and shows its picture. */
  const painted = activeShelf === IMAGINED.id;
  const picture = painted && only ? worldBySlug(only.slug)?.card : undefined;

  /* Open the list where the reader is, with one voyage of context above. The
     offset is counted from the list itself: scrollIntoView would also move the page. */
  const list = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    const here = box.querySelector<HTMLElement>('[aria-current="page"]');
    const before = here?.previousElementSibling as HTMLElement | null | undefined;
    box.scrollTop = before ? before.offsetTop : 0;
  }, [rows, isSearching]);

  /* A panel that closes under the keyboard hands it back to the door it came
     from, instead of to the top of the page. */
  useEffect(
    () => () => {
      if (document.activeElement && document.activeElement !== document.body) return;
      document.querySelector<HTMLElement>(".map-atlas-door")?.focus({ preventScroll: true });
    },
    [],
  );

  /* The voyage on the map is already open: choosing it goes back to it instead
     of loading the page again. A new tab is still the reader's to ask for. */
  const stay = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onClose();
  };

  return (
    <DraggableWindow title="Choose a voyage" className="is-switcher" onClose={onClose} width={920} initial={{ left: 10, top: "var(--vm-top)" }} phoneHeight="full">
      <section aria-label="Choose a voyage" className="vm" data-searching={isSearching || undefined}>
        <AtlasSearch
          key={search.run}
          autoFocus={search.focus}
          placeholder="Traveller, voyage or place"
          onActiveChange={onActiveChange}
          browseAll={false}
          browse={false}
        />

        <Icon name="lens" size={20} className="vm-lens" />
        {isSearching && (
          <button type="button" className="vm-clear" aria-label="Clear the search" onClick={() => clearSearch(true)}>
            <Icon name="close" size={16} />
          </button>
        )}

        <div className="vm-worlds" role="group" aria-label="World">
          {worlds.map((w) => (
            <button
              key={w.id}
              type="button"
              className="vm-world"
              aria-pressed={!isSearching && activeShelf === w.id}
              onClick={() => {
                setActiveShelf(w.id);
                if (isSearching) clearSearch(false);
              }}
            >
              <Icon name={SHELF_ICON[w.id]} size={30} />
              <span className="vm-world-text">
                <span className="vm-world-name">{w.label}</span>
                <span className="vm-world-count">{counted(w)}</span>
                <span className="vm-world-told">{w.descriptor}</span>
              </span>
            </button>
          ))}
        </div>

        {!isSearching && (
          <nav className="vm-list" ref={list} aria-label={`Voyages · ${worlds.find((w) => w.id === activeShelf)?.label}`}>
            {/* Offered only once a second nature has content: see lib/realms.ts. */}
            {natures.length > 0 && (
              <div className="atlas-chips vm-natures" role="group" aria-label="Nature">
                {[{ id: null, label: "All", descriptor: undefined }, ...natures].map((n) => (
                  <button
                    key={n.label}
                    type="button"
                    className={`atlas-chip ${activeNature === n.id ? "cur" : ""}`}
                    aria-pressed={activeNature === n.id}
                    title={n.descriptor}
                    onClick={() => setActiveNature(n.id)}
                  >
                    {n.label}
                  </button>
                ))}
              </div>
            )}

            {only ? (
              <div className="vm-only">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {picture && <img src={picture.url} width={picture.width} height={picture.height} alt={picture.alt} />}
                <p className="vm-only-facts">
                  <span className="vm-years">{listYears(only.years)}</span>
                  {only.slug === voyage?.slug && <span className="vm-here">On the map now</span>}
                </p>
                <h2>{listTitle(only.title)}</h2>
                <p className="vm-by">{only.by}</p>
                <p className="vm-blurb">{only.blurb}</p>
                <a className="vm-go" href={only.href} onClick={only.slug === voyage?.slug ? stay : undefined}>
                  {only.slug === voyage?.slug ? "Back to the voyage" : painted ? "Open the map" : "Start this voyage"}
                </a>
              </div>
            ) : (
              rows.map((v) => {
                const here = v.slug === voyage?.slug;
                return (
                  <a
                    key={v.slug}
                    className="vm-row"
                    href={v.href}
                    aria-current={here ? "page" : undefined}
                    onClick={here ? stay : undefined}
                  >
                    <span className="vm-years">{listYears(v.years)}</span>
                    <strong>{listTitle(v.title)}</strong>
                    <span className="vm-by">{v.by}</span>
                    {here && <span className="vm-here">On the map now</span>}
                  </a>
                );
              })
            )}
            {activeShelf === "space" && (
              <a
                className="vm-map"
                href={SOLAR_SYSTEM.href}
                aria-current={voyage ? undefined : "page"}
                onClick={voyage ? undefined : stay}
              >
                <Icon name="system" size={22} />
                <span>
                  <strong>{SOLAR_SYSTEM.label}</strong>
                  <span className="vm-by">The map by itself, on any day from 1800 to 2050</span>
                </span>
                {!voyage && <span className="vm-here">On the map now</span>}
              </a>
            )}
          </nav>
        )}

        <div className="vm-foot">
          <a href={ATLAS_PAGE.href}>Open the full Atlas →</a>
          {voyage && (
            <a href={voyageLogPath(voyage.slug)}>
              <Icon name="scroll" size={18} />
              Current voyage as text
            </a>
          )}
        </div>
      </section>
    </DraggableWindow>
  );
}
