import type { Metadata } from "next";
import TitlePage from "@/components/TitlePage";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import AtlasSearch from "@/components/AtlasSearch";
import { ATLAS, voyageLogPath, type AtlasEntry } from "@/lib/voyages";
import { IMAGINED, NATURES, natureOf, realmOf } from "@/lib/realms";
import { PAINTED_WORLDS, shelves } from "@/lib/worlds";
import { groupByEra } from "@/lib/atlasIndex";
import { SOLAR_SYSTEM } from "@/lib/nav";

export const metadata: Metadata = {
  title: "The Atlas",
  description: "Every voyage published on Terraveler: choose a route and sail it through time.",
};


export default async function Voyages({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  /* The atlas absorbed /search, which was forty-three lines wrapping this same
     component in a hero. Results belong where the things are. */
  const q = (await searchParams).q?.trim() ?? "";
  const ordered = groupByEra(ATLAS);
  /* The first section of each realm carries its anchor, so the realm index
     above the list lands on Earth's first century or on Worlds itself. */
  const anchored = new Set<string>();
  const anchorFor = (g: (typeof ordered)[number]) => {
    const id = realmOf(g.items[0]).id;
    if (anchored.has(id)) return undefined;
    anchored.add(id);
    return `realm-${id}`;
  };

  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow="Published voyages"
        title="The Atlas"
        dek="Explore historical routes through time and evidence: coordinate-verified paths, verbatim logs, and cited sources."
        background="/login-backgrounds/cellarius-scenographia-copernicani.jpg"
        credit="Scenographia Systematis Copernicani · 1660 · Andreas Cellarius"
        actions={[
          { href: "#find", label: "Search the atlas" },
          { href: "/contribute", label: "Suggest a voyage", variant: "secondary" },
        ]}
        meta={[`${ATLAS.length} voyages published`, "Earth and beyond", "Logs available"]}
        wide
      >
        <section className="ed-panel ed-atlas-panel">
          <p>
            Every voyage on Terraveler is verified before it sails: real routes, the
            navigators&rsquo; own words, sources cited. Choose a route and scrub through time.
          </p>
        </section>

        <section id="find" className="ed-find">
          <h2 className="ed-find-title">Find a voyage</h2>
          <p className="ed-find-note">
            {ATLAS.length} published. Search by place, navigator or era — and if the atlas
            does not hold it, that empty result becomes editorial signal for what it should
            hold next.
          </p>
          <AtlasSearch initialQuery={q} autoFocus={Boolean(q)} />
        </section>

        {/* The same realms, in the same words, as the switcher on the map. */}
        <nav className="ed-realm-index" aria-label="Realms">
          {shelves().map((r) => (
            <a key={r.id} href={`#realm-${r.id}`}>
              {r.label} <span>· {r.count}</span>
            </a>
          ))}
        </nav>

        {ordered.map((g) => (
          <section key={g.key} id={anchorFor(g)} className="ed-index-section">
            <h2>
              {g.label}
              <span> · {g.items.length}</span>
            </h2>
            <div className="ed-voyage-grid">
              {g.items.map((v) => (
                <article key={v.slug} className="ed-voyage-card">
                  <a className="ed-voyage-main" href={v.href}>
                    {/* Realm and nature, every time: documented and imagined
                        must never be told apart only by context. */}
                    <span className="ed-voyage-kicker">
                      {realmOf(v).label} · {NATURES.find((n) => n.id === natureOf(v))!.label}
                    </span>
                    <strong>{v.title}</strong>
                    <span className="voy-meta">{v.navigator} · {v.years}</span>
                    <span className="voy-blurb">{v.blurb}</span>
                  </a>
                  {/* Opening the voyage on the map was only ever a click on
                      the title, which nothing said; the one stated action was
                      the secondary one. Both are said now, in that order. */}
                  <div className="ed-voyage-footer">
                    <a className="ed-voyage-open" href={v.href}>Open on the map →</a>
                    <a className="ed-voyage-log" href={voyageLogPath(v.slug)}>Read the log</a>
                  </div>
                </article>
              ))}
              {/* A map and not a voyage, so it is beside them and not counted. */}
              {realmOf(g.items[0]).id === "space" && (
                <article className="ed-voyage-card">
                  <a className="ed-voyage-main" href={SOLAR_SYSTEM.href}>
                    <span className="ed-voyage-kicker">{realmOf(g.items[0]).label} · Map</span>
                    <strong>{SOLAR_SYSTEM.label}</strong>
                    <span className="voy-meta">On any day from 1800 to 2050</span>
                    <span className="voy-blurb">
                      The planets, their moons and the stars where they stood on the day you choose. Touch one to
                      read what it is, and which voyages went there.
                    </span>
                  </a>
                  <div className="ed-voyage-footer">
                    <a className="ed-voyage-open" href={SOLAR_SYSTEM.href}>Open the map →</a>
                  </div>
                </article>
              )}
            </div>
          </section>
        ))}

        {/* Worlds that exist only in a work. Never counted among the voyages,
            and never without the word that says what they are. */}
        {PAINTED_WORLDS.length > 0 && (
          <section id={`realm-${IMAGINED.id}`} className="ed-index-section">
            <h2>
              {IMAGINED.label}
              <span> · {PAINTED_WORLDS.length}</span>
            </h2>
            <div className="ed-voyage-grid">
              {PAINTED_WORLDS.map((w) => (
                <article key={w.slug} className="ed-voyage-card">
                  <a className="ed-voyage-main" href={w.href}>
                    <span className="ed-voyage-kicker">{IMAGINED.label} · {w.work}</span>
                    <strong>{w.title}</strong>
                    <span className="voy-meta">{w.author} · {w.years}</span>
                    <span className="voy-blurb">{w.blurb}</span>
                  </a>
                  <div className="ed-voyage-footer">
                    <a className="ed-voyage-open" href={w.href}>Open the painted map →</a>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        <p className="ed-muted">
          Missing a voyage? The atlas grows by request —{" "}
          <a href="/contribute">see what it is looking for</a>.
        </p>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
