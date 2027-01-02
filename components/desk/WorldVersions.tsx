"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { WorldDesk } from "@/lib/worldSync";
import "./MapJudge.css";

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Rome" });

/* One world of the repository. The first version in the list is what readers see. */
export default function WorldVersions({ world, title, repo, desk, faults }: { world: string; title: string; repo: string; desk: WorldDesk; /** Why the page shows the built-in map instead of the accepted one. */ faults: string[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [asking, setAsking] = useState(0);
  const [error, setError] = useState("");
  async function ask(name: string, body: object) {
    setBusy(name); setError("");
    try {
      const r = await fetch(`/api/desk/worlds/${world}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) setError((await r.json().catch(() => null))?.error ?? "The Desk did not answer. Load the page again.");
    } catch { setError("The Desk did not answer. Load the page again."); }
    setBusy(""); setAsking(0); router.refresh();
  }
  const [now, ...earlier] = desk.versions;
  const past = earlier.filter((v, i) => v.delivery_id !== now.delivery_id && earlier.findIndex((w) => w.delivery_id === v.delivery_id) === i);
  const pull = (n: number) => <a href={`https://github.com/${repo}/pull/${n}`} target="_blank" rel="noopener noreferrer">Open GitHub</a>;

  return <main className="mj mjw">
    <header className="mj-head">
      <h1 className="mj-title"><i>The versions of </i>{title}</h1>
      <p className="mj-lede">{faults.length ? `Map ${now.delivery_id} is accepted, but the page cannot show it, so readers see the one built into the site. ${faults.join(" ")}` : now ? `Readers see map ${now.delivery_id}, ${now.stops} stops, online since ${when(now.published_at)}.` : "No map from the repository is online yet. Readers see the one built into the site."}</p>
      <p className="mj-soft">Painted in <a href={`https://github.com/${repo}`} target="_blank" rel="noopener noreferrer">{repo}</a>. {desk.checked_at ? `Last read ${when(desk.checked_at)}.` : "Not read yet."}</p>
      <button type="button" className="mj-btn" disabled={!!busy} onClick={() => ask("sync", { action: "sync" })}>{busy === "sync" ? "Reading the repository" : desk.notes.length ? "Try again" : "Read the repository now"}</button>
      {error && <p className="mj-error" role="alert">{error}</p>}
    </header>
    {desk.notes.length > 0 && <section><h2>To settle</h2><ul>{desk.notes.map((n, i) => <li key={i}>{n.pull && `Proposal ${n.pull}. `}{n.text}{n.pull && <> {pull(n.pull)}</>}</li>)}</ul></section>}
    {desk.waiting.length > 0 && <section><h2>Waiting for you</h2><p className="mj-soft">A map is accepted here. Merging a new map on GitHub does not put it online until you accept it.</p><ul>{desk.waiting.map((w) => <li key={w.id}><a className="mj-link" href={`/desk/maps/${w.id}`}>Look at map {w.id}</a> {w.pull ? <>Proposal {w.pull}{w.author && ` by ${w.author}`}. {pull(w.pull)}</> : "Found in the repository"}</li>)}</ul></section>}
    {past.length > 0 && <section><h2>Earlier versions</h2><ul>{past.map((v) => <li key={v.id}>
      <p><a className="mj-link" href={`/desk/maps/${v.delivery_id}`}>Map {v.delivery_id}</a> {v.stops} stops, online from {when(v.published_at)}{v.author && `, by ${v.author}`}</p>
      {asking !== v.delivery_id ? <button type="button" className="mj-reject" disabled={!!busy} onClick={() => setAsking(v.delivery_id)}>Put this version back</button>
        : <div><p className="mj-soft">Readers will see map {v.delivery_id} instead of map {now.delivery_id}. Nothing is erased, and you can return.</p>
          <div className="mj-yesno"><button type="button" disabled={!!busy} onClick={() => ask("back", { action: "put-back", delivery: v.delivery_id })}>{busy === "back" ? "Putting it back" : "Put it back"}</button>
            <button type="button" disabled={!!busy} onClick={() => setAsking(0)}>Cancel</button></div></div>}
    </li>)}</ul></section>}
  </main>;
}
