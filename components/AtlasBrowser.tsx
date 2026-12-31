"use client";

import { useCallback, useMemo, useState } from "react";
import Icon from "@/components/Icon";
import AtlasSearch from "@/components/AtlasSearch";
import DraggableWindow from "@/components/DraggableWindow";
import { ATLAS, voyageLogPath } from "@/lib/voyages";
import { ATLAS as ATLAS_PAGE } from "@/lib/nav";
import { natureOf, naturesOnOffer, realmOf, type Nature } from "@/lib/realms";
import { choices, shelves, type Shelf } from "@/lib/worlds";
import type { Voyage, Navigator } from "@/lib/types";

/* THE SWITCHER'S PANEL — "which world, which voyage, and how do I change it?"
 *
 * It was called "The Atlas", which is also the name of /voyages, a different
 * page with its own search: one name for two experiences. And it listed
 * nothing. A reader had to already know what to type; on some loads a list of
 * five appeared, fetched from the VPS, absent whenever the backend was slow or
 * the realm held only the voyage being read.
 *
 * Now the list is the realm, whole, grouped as /voyages groups it, built from
 * the index the bundle already carries — so it is there on every load. In
 * order: what you are looking at; which realm; (which nature, once there is
 * more than one); search; the list; the way out to the full atlas. Search sits
 * above the list rather than below it, because below twenty-two voyages it
 * would be a field nobody scrolls to.
 *
 * The last choice, "Imagined", opens paintings instead of the globe: worlds that
 * exist only in a work (lib/worlds.ts). */
export default function AtlasBrowser({
  onClose,
  voyage,
  navigator,
}: {
  onClose: () => void;
  voyage: Voyage;
  navigator: Navigator;
}) {
  const realms = useMemo(() => shelves(), []);
  const [activeRealm, setActiveRealm] = useState<Shelf["id"]>(() => realmOf(voyage).id);
  const natures = useMemo(() => naturesOnOffer(ATLAS), []);
  const [activeNature, setActiveNature] = useState<Nature | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const onActiveChange = useCallback((a: boolean) => setIsSearching(a), []);

  const realm = realms.find((r) => r.id === activeRealm) ?? realms[0];
  const groups = useMemo(
    () =>
      choices(
        ATLAS.filter(
          (v) => realmOf(v).id === activeRealm && (!activeNature || natureOf(v) === activeNature),
        ),
        activeRealm,
      ),
    [activeRealm, activeNature],
  );

  const years =
    navigator.birth_year
      ? voyage.kind === "space"
        ? `launched ${navigator.birth_year}`
        : `${navigator.birth_year}–${navigator.death_year ?? ""}`
      : "";

  return (
    <DraggableWindow title="Choose a voyage" onClose={onClose} width={390} initial={{ left: 216, top: 96 }} phoneHeight="full">
      <section aria-label="Choose a voyage" className="atlas-browser">
        {/* What you are looking at, first: the switcher's own question. */}
        <div className="switcher-now">
          <span className="cart-kicker">Now showing · {realmOf(voyage).label}</span>
          <div className="current-voyage-title">{voyage.title}</div>
          <div className="current-voyage-nav">
            <strong>{navigator.name}</strong>
            {years && ` (${years})`}
          </div>
          <a className="log-full-link" href={voyageLogPath(voyage.slug)}>
            <Icon name="scroll" size={15} /> Read the log as text
          </a>
        </div>

        {realms.length > 1 && (
          <div className="atlas-chips switcher-realms" role="group" aria-label="Realm">
            {realms.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`atlas-chip ${activeRealm === r.id ? "cur" : ""}`}
                aria-pressed={activeRealm === r.id}
                onClick={() => setActiveRealm(r.id)}
              >
                {r.label} · {r.count}
              </button>
            ))}
          </div>
        )}
        <p className="realm-explanation">{realm.descriptor}</p>

        {/* Offered only once a second nature has content: see lib/realms.ts. */}
        {natures.length > 0 && (
          <div className="atlas-chips switcher-natures" role="group" aria-label="Nature">
            <button
              type="button"
              className={`atlas-chip ${activeNature === null ? "cur" : ""}`}
              aria-pressed={activeNature === null}
              onClick={() => setActiveNature(null)}
            >
              All
            </button>
            {natures.map((n) => (
              <button
                key={n.id}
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

        <AtlasSearch
          placeholder="Search voyages, navigators, places…"
          kind={activeRealm}
          onActiveChange={onActiveChange}
          browseAll={false}
          browse={false}
        />

        {!isSearching && (
          <nav className="switcher-list" aria-label={`Voyages · ${realm.label}`}>
            {groups.map((g) => (
              <div key={g.key} className="switcher-group">
                {/* A realm that is its own group needs no second heading. */}
                {groups.length > 1 && <div className="switcher-group-head">{g.label}</div>}
                {g.items.map((v) => {
                  const here = v.slug === voyage.slug;
                  return (
                    <a
                      key={v.slug}
                      className="switcher-item"
                      href={v.href}
                      aria-current={here ? "page" : undefined}
                    >
                      <strong>{v.title}</strong>
                      <span>
                        {v.by} · {v.years}
                      </span>
                    </a>
                  );
                })}
              </div>
            ))}
          </nav>
        )}

        <a className="switcher-full" href={ATLAS_PAGE.href}>
          See the full Atlas →
        </a>
      </section>
    </DraggableWindow>
  );
}
