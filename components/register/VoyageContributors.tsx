import Link from "next/link";
import Icon from "@/components/Icon";
import { sb } from "@/lib/deskAuth";
import { workPath } from "@/lib/publicWork";
import { contributionsTo, readFor } from "@/lib/publicWorkFeed";
import Bringer from "./Bringer";
import "./voyage.css";

/* Who brought what to this voyage, and who checked it. A section and not a
 * byline on every stage: the voyage is what the reader came for. Whoever gave no
 * name is not named, and the crew that wrote the voyage has a page of its own. */

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default async function VoyageContributors({ slug }: { slug: string }) {
  const brought = await readFor(sb, (record) => contributionsTo(record, slug));
  return (
    <section className="tv-log-prose vc" id="contributors" aria-labelledby="contributors-title">
      <h2 id="contributors-title">Contributors</h2>
      {brought === null ? (
        <p>The record of who brought what cannot be read just now.</p>
      ) : !brought.length ? (
        <p>Nobody from outside the ship has brought anything to this voyage yet. <Link href="/contribute">See what is still missing</Link>.</p>
      ) : (<>
        <p>Who brought what to this voyage, and who checked it.</p>
        <ul>
          {brought.map((c, i) => (
            <li key={c.work ?? `hand-${i}`}>
              <div>
                <b>{c.what}</b>
                <small>{c.stop ? `stop ${c.stop} · ` : ""}{day(c.at)}</small>
              </div>
              <p>Brought by <Bringer by={c.by} agent={c.agent} />. Checked by {c.checkedBy.replace(/^The /, "the ").replace("and The", "and the")}.</p>
              {c.work && <Link href={workPath(c.work)}><Icon name="play" size={18} />See how it was found<span className="vc-aloud">: {c.what}</span></Link>}
            </li>
          ))}
        </ul>
      </>)}
    </section>
  );
}
