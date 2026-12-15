"use client";

import { useMemo, useState } from "react";
import Icon from "@/components/Icon";
import AtlasSearch from "@/components/AtlasSearch";
import DraggableWindow from "@/components/DraggableWindow";
import { ATLAS, voyageLogPath } from "@/lib/voyages";
import type { Voyage, Navigator } from "@/lib/types";
import { realmOf, realmsWithCounts, type RealmId } from "@/lib/realms";

export default function AtlasBrowser({
  onClose,
  voyage,
  navigator,
}: {
  onClose: () => void;
  voyage: Voyage;
  navigator: Navigator;
}) {
  /* Tabs, counts and the sentence under them all come from lib/realms.ts:
     the panel no longer knows how many realms there are or what they are
     called. */
  const realms = useMemo(() => realmsWithCounts(ATLAS), []);
  const total = ATLAS.length;
  const [activeKind, setActiveKind] = useState<RealmId>(() => realmOf(voyage).id);

  const [isSearching, setIsSearching] = useState(false);

  const explanation = realmOf({ kind: activeKind }).descriptor;

  const currentVoyageLabel = voyage.kind === "space" ? "CURRENT MISSION" : "CURRENT VOYAGE";

  return (
    <DraggableWindow title="The Atlas" onClose={onClose} width={390} initial={{ left: 72, top: 168 }}>
      <section aria-label="The Atlas" className="atlas-browser">
        {!isSearching && (
          <div className="atlas-browser-orientation">
            <span className="cart-kicker">THE ATLAS</span>
            <div className="atlas-orientation-title">
              {total} voyages across {realms.length === 1 ? "one realm" : `${realms.length} realms`}
            </div>
          </div>
        )}

        {!isSearching && (
          <div className="atlas-chips" role="group" aria-label="Realm">
            {realms.map(({ realm, count }) => (
              <button
                key={realm.id}
                type="button"
                className={`atlas-chip ${activeKind === realm.id ? "cur" : ""}`}
                aria-pressed={activeKind === realm.id}
                onClick={() => setActiveKind(realm.id)}
              >
                {realm.label} · {count}
              </button>
            ))}
          </div>
        )}

        {!isSearching && <div className="realm-explanation">{explanation}</div>}

        <AtlasSearch
          placeholder="Search voyages, navigators, places…"
          kind={activeKind}
          excludeSlug={voyage.slug}
          onActiveChange={setIsSearching}
          browseAll={false}
        />

        {!isSearching && (
          <div className="current-voyage-section">
            <span className="cart-kicker">{currentVoyageLabel}</span>
            <div className="current-voyage-title">{voyage.title}</div>
            <div className="current-voyage-nav">
              <strong>{navigator.name}</strong>
              {navigator.birth_year
                ? voyage.kind === "space"
                  ? ` (launched ${navigator.birth_year})`
                  : ` (${navigator.birth_year}–${navigator.death_year ?? ""})`
                : ""}
            </div>
            <div className="current-voyage-ships">{voyage.ships}</div>

            <div className="current-voyage-actions">
              <a className="log-full-link" href={voyageLogPath(voyage.slug)}>
                <Icon name="scroll" size={15} /> Read voyage log as text →
              </a>
            </div>
          </div>
        )}

        {!isSearching && (
          <div className="atlas-grow-cta">
            <span className="cart-kicker">HELP THE ATLAS GROW</span>
            <p className="cta-text">
              Know of a missing voyage or unresolved story? Explore open Waypoints in the Chartroom.
            </p>
            <a className="cta-link" href="/contribute">
              Visit the Chartroom →
            </a>
          </div>
        )}
      </section>
    </DraggableWindow>
  );
}
