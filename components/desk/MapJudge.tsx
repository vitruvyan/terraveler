"use client";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { MapStatus, StopView, WordChange } from "@/lib/mapDeliveries";
import type { MapAnswer, MapLetter, MapQuestion, MapVerdict } from "@/lib/mapQuestions";
import "./MapJudge.css";

/* A delivered map, one question at a time, and each question with the view that
   answers it: on a phone, all together, beside the verse, as one road, alone.
   The words are the author's too: the same questions stand in the guide. */

type Answer = Partial<Pick<MapAnswer, "yes" | "stops" | "note">>;
interface Source { label: string; url: string }
export interface MapFacts { author: string; authorUrl?: string; work: string; license: string; madeWith: string; invented?: string; repo: string; commit: string; megabytes: number; texts: Source[]; borrowed: Source[] }
export interface MapJudgeProps {
  id: number; status: MapStatus; kind: "sample" | "whole"; sheet: boolean; title: string; questions: MapQuestion[]; stops: StopView[];
  /** Stops of the version before that are gone. */
  missing: string[];
  /** A version of this map has been looked at before. */
  again: boolean;
  /** The world in our repository this map belongs to, and the proposal it came with. */
  world: string | null; pull: number | null;
  /** Why the page of the world could not show this map. */
  problems: string[];
  /** Stops this map changes that hold something only the site's own files know: lettering, movement. */
  ours: string[];
  /** What moved since the editor last opened this proposal. */
  since: { changed: string[]; missing: string[]; words: number } | null;
  /** Everything a reader can read that differs from what they read now: an author or a licence changes no picture. */
  words: WordChange[];
  /** Where readers see an accepted map from its author's own repository, unless it was taken off. */
  page: { href: string; off: boolean } | null;
  letter: MapLetter | null; facts: MapFacts;
}

const NUMBER = ["no", "one", "two", "three", "four", "five"];
const ready = (a: Answer | undefined) => a?.yes === true || (a?.yes === false && !!a.stops?.length && !!a.note?.trim());

const END: Record<Exclude<MapStatus, "waiting">, { title: string; what: string }> = {
  accepted: { title: "Map accepted.", what: "Terraveler keeps a copy of this version, and readers see it from now on." },
  changes: { title: "Suggestions sent.", what: "When the new version arrives, you will see which stops changed." },
  rejected: { title: "Map rejected.", what: "The author gets your reason." },
  replaced: { title: "There is a newer version.", what: "The author sent this map again before you answered. The new one waits under Today." },
};

/** In our repository one yes does everything, and the answers travel as a comment. */
const WORLD_END: Partial<Record<MapStatus, { title: string; what: string }>> = {
  accepted: { title: "Map accepted.", what: "It is in the repository, and readers see it from now on." },
  changes: { title: "Suggestions sent.", what: "The painter reads them in the proposal. When it changes, it comes back here." },
  rejected: { title: "Map rejected.", what: "The painter reads your reason in the proposal, which is now closed." },
  replaced: { title: "This proposal moved on.", what: "It was changed or closed before you answered. If there is a newer version, it waits under Today." },
};

export default function MapJudge({ id, status, kind, sheet, title, questions, stops, missing, again, world, pull, problems, ours, since, words, page, letter, facts }: MapJudgeProps) {
  const router = useRouter();
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState(() => Math.max(0, stops.findIndex((s) => s.change)));
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [rejecting, setRejecting] = useState(false);
  const [why, setWhy] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");

  const src = (s: StopView) => `/api/desk/maps/${id}/picture?file=${encodeURIComponent(s.picture.file)}`;
  const question = questions[at], answer = answers[question.id] ?? {}, stop = stops[seen];
  const set = (next: Answer) => setAnswers((all) => ({ ...all, [question.id]: { ...all[question.id], ...next } }));
  const left = questions.filter((q) => !ready(answers[q.id])).length;
  const toImprove = questions.some((q) => answers[q.id]?.yes === false);
  const changed = stops.filter((s) => s.change);
  const thing = kind === "sample" ? "stop" : "map";

  async function send(verdict: MapVerdict) {
    setSending(true); setError("");
    try {
      const r = await fetch(`/api/desk/maps/${id}`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verdict, reason: why, answers: questions.flatMap((q) => answers[q.id]?.yes === undefined ? [] : [{ question: q.id, ...answers[q.id] }]) }) });
      if (r.ok) { setWarning((await r.json().catch(() => null))?.warning ?? ""); router.refresh(); return; }
      setError((await r.json().catch(() => null))?.error ?? "The Desk did not answer. Load the page again before you retry.");
    } catch { setError("The Desk did not answer. Load the page again before you retry."); }
    setSending(false);
  }

  async function put(action: "take-off" | "put-back") {
    setSending(true); setError("");
    const r = await fetch(`/api/desk/maps/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).catch(() => null);
    if (r?.ok) { setRejecting(false); router.refresh(); }
    else setError((await r?.json().catch(() => null))?.error ?? "The Desk did not answer. Load the page again to see where things stand.");
    setSending(false);
  }

  if (status !== "waiting") {
    const end = kind === "sample" && status === "accepted" ? { title: "First stop accepted.", what: "The author can now paint the rest." } : (world && WORLD_END[status]) || END[status];
    return <main className="mj"><section className="mj-end">
      <p className="mj-label">{title}</p>
      <h1 className="mj-title">{end.title}</h1>
      <p className="mj-lede">{warning || (page?.off ? "You took it off the site. Readers do not see it, and its copy is kept." : end.what)}</p>
      {page && <div>
        {!page.off && <p><a className="mj-link" href={page.href}>See its page</a></p>}
        {page.off ? <button type="button" className="mj-btn" disabled={sending} onClick={() => put("put-back")}>Put it back on the site</button>
          : !rejecting ? <button type="button" className="mj-reject" onClick={() => setRejecting(true)}>Take it off the site</button>
          : <><p>Its page and its pictures leave the site. A copy already opened by a reader can last a day.</p>
            <div className="mj-yesno"><button type="button" className="mj-no" disabled={sending} onClick={() => put("take-off")}>Take it off</button><button type="button" disabled={sending} onClick={() => setRejecting(false)}>Cancel</button></div></>}
        {error && <p className="mj-error" role="alert">{error}</p>}
      </div>}
      {letter && <div className="mj-letter">
        <h2>{world && !pull ? "Your notes" : "What the author reads"}</h2>
        <p>{letter.opening}</p>
        {letter.notes.map((n) => <div key={n.question}><h3>{n.question}</h3><p className="mj-letter-at">{n.stops.join(", ")}</p><p className="mj-lines">{n.note}</p></div>)}
      </div>}
      <p><a className="mj-link" href="/desk/today">Back to Today</a>{world && <> <a className="mj-link" href={`/desk/worlds/${world}`}>Versions of this world</a></>}</p>
    </section></main>;
  }

  const road = stops.map((s) => ({ name: `${s.n}. ${s.name}`, x: s.marks[0]?.x ?? 0, y: s.marks[0]?.y ?? 0 }));
  const view: Record<MapQuestion["id"], ReactNode> = {
    clear: <div className="mj-pair">
      <Picture key={stop.id} className="mj-phone" src={src(stop)} stop={stop} crop label="The stop as a phone shows it" />
      <div><h3 className="mj-stop">{stop.name}</h3><p className="mj-label">{stop.place}</p><p className="mj-soft">Shown as wide as a phone. Tall scenes scroll.</p></div>
    </div>,
    style: <div className="mj-grid">{stops.map((s) => <figure key={s.id}><img src={src(s)} alt={s.picture.alt} loading="lazy" /><figcaption>{s.n}. {s.name}</figcaption></figure>)}</div>,
    faithful: <div className="mj-pair">
      <Picture key={stop.id} className="mj-page" src={src(stop)} stop={stop} marks={stop.marks} label="The stop with the places a reader can touch" />
      <div>
        <h3 className="mj-stop">{stop.name}</h3>{stop.name_english && <p className="mj-soft">{stop.name_english}</p>}
        {stop.quotation ? <><p className="mj-label">The verse, {stop.quotation.locus}{stop.edition && <>. <a href={stop.edition.source_url} target="_blank" rel="noopener noreferrer nofollow">Check it</a></>}</p><p className="mj-verse">{stop.quotation.original.join("\n")}</p>
          {stop.quotation.english && <p className="mj-label">In English{stop.translation && <>, {stop.translation.title}. <a href={stop.translation.source_url} target="_blank" rel="noopener noreferrer nofollow">Check it</a></>}</p>}
          {stop.quotation.english && <p className="mj-lines mj-soft">{stop.quotation.english.join("\n")}</p>}</> : <p className="mj-label">{stop.place}. No verse is quoted.</p>}
        {stop.figures.length > 0 && <><p className="mj-label">What readers can touch</p>{stop.figures.map((f, i) => <p key={i}>{f.name}{f.note && <span className="mj-soft">, {f.note}</span>}</p>)}</>}
        {facts.invented && <><p className="mj-label">What the author says the map invents</p><p className="mj-soft">{facts.invented}</p></>}
        <p className="mj-label">What the author says the picture shows</p><p className="mj-soft">{stop.picture.alt}</p>
        <p className="mj-label">Drawn by {stop.by}</p><p className="mj-soft">{stop.made_with}</p>
      </div>
    </div>,
    path: sheet ? <Picture className="mj-alone" src={src(stop)} stop={stop} marks={road} label="The whole map" />
      : <><div className="mj-road" tabIndex={0} role="group" aria-label="The whole map, top to bottom">{stops.map((s) => <img key={s.id} src={src(s)} alt={s.picture.alt} width={s.picture.width} height={s.picture.height} loading="lazy" />)}</div>
        <p className="mj-soft">Scroll from the first stop to the last, as a reader does.</p></>,
    beautiful: <Picture key={stop.id} className="mj-alone" src={src(stop)} stop={stop} label="The picture alone" />,
  };
  const choosing = question.id === "clear" || question.id === "faithful" || (question.id === "beautiful" && !sheet);

  return <main className="mj">
    <header className="mj-head">
      <h1 className="mj-title"><i>Help us </i>improve this map</h1>
      <p className="mj-lede">{kind === "sample" ? `It is the start of ${title}` : `It is ${title}, ${stops.length} stops`}, drawn by {facts.author}. Answer {NUMBER[questions.length]} questions and tell the author what would make it better.</p>
      <p className="mj-soft">Files and sizes are already in order. The licence and the verses are the author’s word: the links to check them are below.</p>
      {world && !pull && <p className="mj-news">This map reached the repository without a proposal you accepted here. Readers see it only if you accept it.</p>}
      {problems.length > 0 && <p className="mj-error">The page of this world cannot show this map yet, so it cannot be accepted: {problems.join(" ")}</p>}
      {ours.length > 0 && <p className="mj-news">It changes {ours.join(", ")}, where the site adds its own lettering or movement. Ask for a check of the page after you accept it.</p>}
      {since && <p className="mj-news">{since.changed.length || since.missing.length ? `Changed since you last looked: ${[...since.changed, ...since.missing.map((m) => `${m}, removed`)].join("; ")}.` : since.words ? "Only words changed since you last looked. Compare them below." : "The map is the same as when you last looked."}</p>}
      {again && <p className="mj-news">{changed.length ? `${world ? "New or changed compared with what readers see" : "New or changed since the last version"}: ${changed.map((s) => s.name).join(", ")}.` : world ? "No stop differs from what readers see." : "No stop changed since the last version."}
        {missing.length > 0 && ` No longer there: ${missing.join(", ")}.`}</p>}
      {words.length > 0 && <section className="mj-words"><h2>{words.length === 1 ? "One text changes" : `${words.length} texts change`}</h2><dl>
        {words.map((w) => <div key={w.where}><dt>{w.where}</dt><dd>{w.was ? <del>{w.was}</del> : "Nothing before"}{" "}{w.now ? <ins>{w.now}</ins> : "Removed"}</dd></div>)}</dl></section>}
      <details className="mj-facts"><summary>Author, licence and files</summary><dl>
        <dt>Author</dt><dd>{facts.authorUrl ? <a href={facts.authorUrl} target="_blank" rel="noopener noreferrer nofollow">{facts.author}</a> : facts.author}</dd>
        <dt>Work</dt><dd>{facts.work}</dd><dt>Licence</dt><dd>{facts.license}</dd><dt>Made with</dt><dd>{facts.madeWith}</dd>
        <dt>Verses from</dt><dd><Sources list={facts.texts} /></dd>
        {facts.borrowed.length > 0 && <><dt>Made by others</dt><dd><Sources list={facts.borrowed} /></dd></>}
        <dt>Files</dt><dd><a href={facts.repo} target="_blank" rel="noopener noreferrer nofollow">{facts.repo.replace("https://", "")}</a>, version {facts.commit.slice(0, 7)}, {facts.megabytes.toFixed(1)} MB</dd>
      </dl></details>
    </header>

    <nav className="mj-tabs" aria-label="Questions">{questions.map((q, i) => {
      const a = answers[q.id], state = a?.yes === undefined ? "Open" : a.yes ? "Yes" : ready(a) ? "No" : "Say how";
      return <button key={q.id} type="button" aria-current={i === at ? "step" : undefined} aria-label={`Question ${i + 1}: ${q.text} ${state}`} onClick={() => setAt(i)}>
        <span>{i + 1}. {q.short}</span><small data-state={a?.yes === undefined ? undefined : a.yes ? "yes" : "no"}>{state}</small></button>;
    })}</nav>

    <h2 className="mj-question" aria-live="polite">{question.text}</h2>
    <div className="mj-work">
      <section className="mj-view" aria-label="The map">
        {view[question.id]}
        {choosing && stops.length > 1 && <div className="mj-strip" role="group" aria-label="Choose a stop" data-words={sheet || undefined}>{stops.map((s, i) =>
          <button key={s.id} type="button" aria-pressed={i === seen} aria-label={`See ${s.name}${s.change ? `, ${s.change}` : ""}`} onClick={() => setSeen(i)}>
            {sheet ? `${s.n}. ${s.name}` : <img src={src(s)} alt="" loading="lazy" />}{s.change && <b aria-hidden="true" />}</button>)}</div>}
      </section>

      <section className="mj-answer" aria-label="Your answer">
        <div className="mj-yesno">
          <button type="button" aria-pressed={answer.yes === true} onClick={() => set({ yes: true })}>Yes</button>
          <button type="button" aria-pressed={answer.yes === false} onClick={() => set({ yes: false, stops: answer.stops?.length ? answer.stops : choosing || stops.length === 1 ? [stop.id] : [] })}>No</button>
        </div>
        {answer.yes === false && <>
          <p id="mj-which">At which stops?</p>
          <div className="mj-picks" role="group" aria-labelledby="mj-which">{stops.map((s) => {
            const on = !!answer.stops?.includes(s.id);
            return <button key={s.id} type="button" aria-pressed={on} aria-label={s.name} onClick={() => set({ stops: on ? answer.stops!.filter((x) => x !== s.id) : [...(answer.stops ?? []), s.id] })}>{s.n}</button>;
          })}</div>
          <p className="mj-label">{stops.filter((s) => answer.stops?.includes(s.id)).map((s) => s.name).join(", ") || "Choose at least one."}</p>
          <label className="mj-field">What would make it better?<textarea rows={4} maxLength={2000} value={answer.note ?? ""} onChange={(e) => set({ note: e.target.value })} /></label>
        </>}
        {ready(answer) && at < questions.length - 1 && <button type="button" className="mj-btn" onClick={() => setAt(at + 1)}>Next question</button>}

        <div className="mj-decide">
          <h2><i>Your</i> decision</h2>
          <p className="mj-soft">{left === questions.length ? `Answer the ${NUMBER[left]} questions first.` : left === 1 ? "One question left." : left ? `${left} questions left.`
            : toImprove ? "The author gets your suggestions and can send a better version."
            : kind === "sample" ? "Nothing to improve: the author can paint the rest." : "Nothing to improve: the map is ready for Terraveler."}</p>
          {!left && !rejecting && <button type="button" className="mj-btn mj-btn-main" disabled={sending || (!toImprove && problems.length > 0)} onClick={() => send(toImprove ? "changes" : "accepted")}>
            {sending ? "Sending" : toImprove ? "Send your suggestions" : `Accept the ${thing}`}</button>}
          {!rejecting ? <button type="button" className="mj-reject" onClick={() => setRejecting(true)}>Reject this {thing}</button> : <>
            <label className="mj-field">Why? The author reads this.<textarea rows={3} maxLength={2000} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
            <div className="mj-yesno"><button type="button" className="mj-no" disabled={sending || !why.trim()} onClick={() => send("rejected")}>Reject</button>
              <button type="button" disabled={sending} onClick={() => setRejecting(false)}>Cancel</button></div>
          </>}
          {error && <p className="mj-error" role="alert">{error}</p>}
        </div>
      </section>
    </div>
  </main>;
}

function Sources({ list }: { list: Source[] }) {
  return <>{list.map((s, i) => <span key={i}>{i > 0 && "; "}<a href={s.url} target="_blank" rel="noopener noreferrer nofollow">{s.label}</a></span>)}</>;
}

/** One picture in a frame that scrolls, with names where a reader can touch. */
function Picture({ className, src, stop, label, crop, marks = [] }: { className: string; src: string; stop: StopView; label: string; crop?: boolean; marks?: { name: string; x: number; y: number }[] }) {
  const [lost, setLost] = useState(false);
  const p = stop.picture, c = crop && p.phone_crop ? p.phone_crop : { x: 0, w: p.width };
  if (lost) return <p className={`${className} mj-lost`}>This picture could not be read from the author’s repository. Load the page again; if it stays away, the repository may be gone.</p>;
  return <div className={className} tabIndex={0} role="group" aria-label={label}>
    <div className="mj-canvas" style={{ width: `${(100 * p.width) / c.w}%`, marginLeft: `${(-100 * c.x) / c.w}%` }}>
      <img src={src} alt={p.alt} width={p.width} height={p.height} onError={() => setLost(true)} />
      {marks.map((m, i) => <span key={i} style={{ left: `${(100 * m.x) / p.width}%`, top: `${(100 * m.y) / p.height}%` }}>{m.name}</span>)}
    </div>
  </div>;
}
