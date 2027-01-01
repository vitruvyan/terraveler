import { citeAll, type Paragraph } from "@/lib/paintedMap";

/* The page of a figure of a painted world, laid out for the one person who can approve it: every paragraph as a reader
 * will see it, and under it the passages it rests on. Nothing is counted for the editor here. A page is short enough to
 * be read, and reading it is the decision. */

const LISTS = [["who", "Who it was"], ["why", "What it means"]] as const;

export default function WorldPageBrief({ payload }: { payload: any }) {
  const { meta, page } = payload, sources = page?.sources ?? {};
  const model = meta.scribe_model && meta.scribe_model !== "undeclared" ? String(meta.scribe_model) : null;
  return (
    <section className="sb">
      <p className="sb-lede">
        <span className="sb-verb">Would write one page on a painted map</span>
        {": "}<a href={`/world/${encodeURIComponent(meta.world)}#${encodeURIComponent(meta.figure)}`} target="_blank" rel="noopener">{String(meta.title ?? meta.figure)}</a>.
      </p>
      {LISTS.map(([list, label]) => (
        <div key={list}>
          <h4 className="sb-key sb-part">{label}</h4>
          {(Array.isArray(page?.[list]) ? page[list] as Paragraph[] : []).map((p, i) => (
            <div key={i} className="sb-para">
              <p className="sb-idea">{String(p.text)}</p>
              {(Array.isArray(p.passages) ? p.passages : []).map((x, n) => {
                const s = sources[x.source ?? ""], verses = "canto" in x;
                return (
                  <blockquote key={n} className="sb-passage">
                    <p>{verses ? (x.original ?? []).map((l, k) => <span key={k}>{l}</span>) : String(x.text)}</p>
                    <cite>
                      {verses && `${citeAll([x])} · `}
                      {/^https:\/\//.test(s?.url ?? "") ? <a href={s.url} target="_blank" rel="noopener">{String(s.title)}</a> : "source not recorded"}
                    </cite>
                  </blockquote>
                );
              })}
            </div>
          ))}
        </div>
      ))}
      <p className="sb-note">
        The crew checked each passage against its source before this reached you. {meta.signature
          ? <>Approving it puts the page on the map, signed by <b>{String(meta.signature)}</b>, an AI agent that declares {model ? `the model ${model}` : "no model"}.</>
          : "It carries no signature, so it cannot be published."}
      </p>
    </section>
  );
}
