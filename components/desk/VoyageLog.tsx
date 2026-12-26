import { deskHref } from "@/lib/deskPlaces";
import {
  ideaPlaceable, logDay, logRows, placeRoute, placementActive, placementDetail, placementEnded, placementSteps, stageGaps, voyageDates, voyageLedger,
  type LogIdea, type LogPlacement, type LogPlate, type LogReady, type LogShow, type LogStage, type StageField, type VoyageLog,
} from "@/lib/deskVoyage";
import { COMMISSION_NOTE } from "@/lib/deskVoyageWrite";
import "./VoyageLog.css";

/* The voyage as a ship's log. The stages run down the column; under each, its
   content sits in layers by the state it is really in, and an idea nobody has
   ruled on is a pencil note in the margin beside the stage it would change.
   Position answers "is this part of the voyage?", so no label has to.

   The view itself only draws. Where it is given `act`, an idea bound to a
   stage carries "Place it here" and a placed fragment carries "Withdraw
   placement"; VoyageRoom holds what they do. Without it a note only links to
   the queue. */

/** What the editor can do on a voyage page, and what has already happened there. */
export type LogActions = {
  place: (seq: number, ideaId: number) => void;
  replace: (seq: number, ideaId: number) => void;
  /** Take a placement back. The reason is kept in the audit, so it is asked for. */
  withdraw: (seq: number, ideaId: number, reason: string) => void;
  /** Ideas whose slot was found taken when the editor tried to place them. */
  filled: number[];
  /** What became of the ideas that left a margin, by stage. */
  notes: Record<number, string[]>;
  /** What the Desk answered about an idea or its placement, by idea. Shown where the button was pressed. */
  said: Record<number, string>;
  /** The idea whose decision is on its way: its buttons wait. */
  busy: number | null;
  /** The placement whose withdrawal is being written, and how to open or shut that form. */
  withdrawing: number | null;
  askWithdraw: (ideaId: number | null) => void;
};

const FIELD: Record<string, string> = { narration: "narration", quotation: "quotation", plate: "plate" };

/** The mono line of a plate: institution, licence, date, source. If the read carries none of it, that is said. */
function PlateCredit({ plate }: { plate: LogPlate }) {
  const line = plate.creditLine ?? [plate.credit, plate.license, plate.date, plate.source].filter(Boolean).join(" · ");
  return <span className="vlog-credit">{line || "The Desk's read carries no credit for this plate. See the public page."}</span>;
}

function Slot({ state, plate, alt }: { state: "empty" | "placed" | "online"; plate?: LogPlate | null; alt?: string }) {
  return <div className="vlog-slot" data-state={state}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {plate?.url ? <img src={plate.url} alt={alt ?? plate.caption ?? "The plate of this stage"} loading="lazy" /> : state === "empty" ? "No plate" : state === "online" ? "Image unavailable" : "File not fetched yet"}
  </div>;
}

function Steps({ placement }: { placement: LogPlacement }) {
  return <ol className="vlog-steps">
    {placementSteps(placement).map((step) => <li key={step.text} data-mark={step.mark} aria-current={step.mark === "now" ? "step" : undefined}>{step.text}</li>)}
  </ol>;
}

/** The form behind "Withdraw placement": a reason, because the audit keeps one, and what cannot be undone. */
function Withdraw({ placement, seq, act }: { placement: LogPlacement; seq: number; act: LogActions }) {
  const id = placement.ideaId;
  const busy = act.busy === id;
  if (act.withdrawing !== id) {
    return <div className="vlog-acts"><button type="button" className="vlog-btn" disabled={act.busy !== null} onClick={() => act.askWithdraw(id)}>Withdraw placement</button></div>;
  }
  return <form className="vlog-withdraw" onSubmit={(event) => {
    event.preventDefault();
    act.withdraw(seq, id, String(new FormData(event.currentTarget).get("reason") ?? ""));
  }}>
    <label htmlFor={`withdraw-${id}`}>Why are you taking it back? The reason is kept in the audit.</label>
    <input id={`withdraw-${id}`} name="reason" type="text" required maxLength={300} autoFocus autoComplete="off" />
    <p>A withdrawal is final: idea #{id} cannot be placed again.{placement.task?.id ? ` Task #${placement.task.id} stays open for the atlas.` : ""}</p>
    <div className="vlog-acts">
      <button type="submit" className="vlog-btn" data-primary="true" disabled={busy}>{busy ? "Withdrawing…" : "Withdraw it"}</button>
      <button type="button" className="vlog-btn" disabled={busy} onClick={() => act.askWithdraw(null)}>Keep it</button>
    </div>
  </form>;
}

function Placement({ placement, seq, act }: { placement: LogPlacement; seq: number; act?: LogActions }) {
  const ended = placementEnded(placement);
  const said = act?.said[placement.ideaId];
  if (ended) return <div className="vlog-layer vlog-gap" data-placement={placement.ideaId} tabIndex={-1}><span className="vlog-lab">Idea #{placement.ideaId} · {FIELD[placement.field]}</span>{ended}</div>;
  const online = placement.state === "online";
  const commission = placement.route === "commission";
  const stalled = placementDetail(placement);
  const body = <>
    <span className="vlog-badge" data-state={online ? "online" : "placed"}>{online ? "Online" : commission ? "Placed · a commission, waits for you" : "Placed · not yet online"}</span>
    <p>{placement.plate?.caption ?? placement.summary ?? `Idea #${placement.ideaId}, for the ${FIELD[placement.field]} of this stage.`}</p>
    {placement.suggestedFile && <span className="vlog-credit">Named by the idea, as a hint for the agent: {placement.suggestedFile}</span>}
    {online && placement.plate ? <PlateCredit plate={placement.plate} /> : <Steps placement={placement} />}
    {stalled && <p className="vlog-filled">{stalled}</p>}
    {said && <p className="vlog-said" role="alert">{said}</p>}
    {act && placementActive(placement) && <Withdraw placement={placement} seq={seq} act={act} />}
  </>;
  if (placement.field !== "plate") return <div className="vlog-layer" data-state={online ? "online" : "placed"} data-placement={placement.ideaId} tabIndex={-1}>{body}</div>;
  return <div className="vlog-plate" data-placement={placement.ideaId} tabIndex={-1}>
    <Slot state={online ? "online" : "placed"} plate={placement.plate} alt={placement.summary ?? undefined} />
    <div className="vlog-cap">{body}</div>
  </div>;
}

/** What "Place it here" starts, said before it is pressed. */
function placeStarts(field: StageField | null): string {
  if (placeRoute(field) === "commission") return `Placing it is a commission. ${COMMISSION_NOTE}`;
  return field === "plate" ? "Placing it opens a task for an agent to fetch the file and its receipt. If the plate passes its checks, the automatic publisher puts it online."
    : "Placing it opens a task for an agent to fetch the passage and its receipt. If the quotation passes its checks, the automatic publisher puts it online.";
}

function Idea({ idea, seq, act }: { idea: LogIdea; seq?: number; act?: LogActions }) {
  const who = [`Idea #${idea.id}`, idea.by, logDay(idea.at)].filter(Boolean).join(" · ");
  /* Only an idea bound to a stage can take a slot. */
  const can = act && seq !== undefined && ideaPlaceable(idea) ? { act, seq } : null;
  const filled = can?.act.filled.includes(idea.id) && idea.field;
  const busy = can?.act.busy === idea.id;
  const said = act?.said[idea.id];
  const duplicates = idea.duplicates ?? [];
  return <article className="vlog-idea" data-idea={idea.id}>
    <span className="vlog-lab">{who}</span>
    {idea.title && idea.title !== idea.proposal && <p>{idea.title}</p>}
    <p className="vlog-hand">{idea.proposal}</p>
    {idea.note && <p>{idea.note}</p>}
    {idea.withdrawn ? <span className="vlog-lab">Its placement was withdrawn. A withdrawal is final: it cannot be placed again.</span>
      : idea.ruled && <span className="vlog-lab">Accepted earlier, and not placed yet</span>}
    {duplicates.length > 0 && <span className="vlog-lab">Asking for the same: {duplicates.map((d) => `#${d.id}${d.title ? ` ${d.title}` : ""}`).join(" · ")}</span>}
    {can && (filled
      ? <p className="vlog-filled">This stage already has a {FIELD[filled]}. Replacing it is a commission. {COMMISSION_NOTE}</p>
      : <p className="vlog-starts">{placeStarts(idea.field)}</p>)}
    {said && <p className="vlog-said" role="alert">{said}</p>}
    {can && <div className="vlog-acts">
      {filled ? <button type="button" className="vlog-btn" data-primary="true" disabled={can.act.busy !== null} onClick={() => can.act.replace(can.seq, idea.id)}>{busy ? "Recording…" : "Replace it"}</button>
        : <button type="button" className="vlog-btn" data-primary="true" disabled={can.act.busy !== null} onClick={() => can.act.place(can.seq, idea.id)}>{busy ? "Placing…" : "Place it here"}</button>}
    </div>}
    <a href={deskHref("voyages", "needs-you", { submission: String(idea.id) })}>Open the proposal</a>
  </article>;
}

const WAITS: Record<LogReady["waits"], string> = { you: "waiting for you", crew: "in the crew's review", publisher: "waiting for the automatic publisher", veto: "in the veto window" };

function Ready({ draft }: { draft: LogReady }) {
  const what = draft.field ? FIELD[draft.field] : draft.kind ?? "draft";
  return <div className="vlog-layer" data-state="ready">
    <span className="vlog-lab">Ready · {what} · {draft.waits === "veto" && draft.vetoEnds ? `veto window closes ${logDay(draft.vetoEnds)}` : WAITS[draft.waits]}</span>
    <p>{draft.summary ?? `Draft #${draft.id}.`}</p>
    <a href={deskHref("voyages", "needs-you", { submission: String(draft.id) })}>{draft.waits === "you" ? "Decide" : "Read it"}</a>
  </div>;
}

function Stage({ stage, act }: { stage: LogStage; act?: LogActions }) {
  const notes = act?.notes[stage.seq] ?? [];
  const gaps = stageGaps(stage);
  const { narration, quotation, plate: plateOnline } = stage.online;
  const plateAsked = !plateOnline && stage.ideas.some((i) => i.field === "plate") && !stage.placements.some((p) => p.field === "plate" && placementActive(p));
  return <li className="vlog-entry" id={`stage-${stage.seq}`}>
    <div className="vlog-stage">
      <span className="vlog-seq">{String(stage.seq).padStart(2, "0")}</span>
      <div>
        <h2 className="vlog-place">{stage.place}
          <small>{[stage.date ?? "date not set", stage.certainty].filter(Boolean).join(" · ")}</small>
        </h2>
        {narration && <div className="vlog-layer" data-state="online"><span className="vlog-lab">Online · narration</span>{narration.text && <p>{narration.text}</p>}</div>}
        {quotation && <div className="vlog-layer" data-state="online">
          <span className="vlog-lab">Online · quotation</span>
          <blockquote>{quotation.text}</blockquote>
          {quotation.citation && <span className="vlog-credit">{quotation.citation}</span>}
        </div>}
        {plateOnline && <div className="vlog-plate">
          <Slot state="online" plate={plateOnline} />
          <div className="vlog-cap"><span className="vlog-badge" data-state="online">Online</span>{plateOnline.caption && <p>{plateOnline.caption}</p>}<PlateCredit plate={plateOnline} /></div>
        </div>}
        {stage.ready.map((draft) => <Ready draft={draft} key={draft.id} />)}
        {stage.tasks.map((task) => <div className="vlog-layer" data-state="work" key={task.id}>
          <span className="vlog-lab">Under way · {task.kind} #{task.id} · {task.delivered ? "delivered, in the crew's review" : task.holder ? `held by ${task.holder}` : "open, no agent yet"}</span>
          {task.summary && <p>{task.summary}</p>}
        </div>)}
        {stage.placements.map((placement) => <Placement placement={placement} seq={stage.seq} act={act} key={`${placement.ideaId}-${placement.field}`} />)}
        {gaps && <div className="vlog-layer vlog-gap">{gaps}</div>}
        {plateAsked && <div className="vlog-plate"><Slot state="empty" /><div className="vlog-cap vlog-gap-note">The stage has no image. The idea beside it would fill this.</div></div>}
      </div>
    </div>
    {(stage.ideas.length > 0 || notes.length > 0) && <aside className="vlog-margin" aria-label={`Ideas for stage ${stage.seq}`}>
      {stage.ideas.length > 1 && <span className="vlog-lab">{stage.ideas.length} ideas for this stage</span>}
      {stage.ideas.map((idea) => <Idea idea={idea} seq={stage.seq} act={act} key={idea.id} />)}
      {notes.map((note) => <span className="vlog-lab vlog-done" key={note}>{note}</span>)}
    </aside>}
  </li>;
}

const NOTHING: Record<LogShow, string> = {
  everything: "Everything in this voyage is online, and nothing new is on its way.",
  "needs-you": "Nothing in this voyage is waiting for you.",
  "under-way": "Nothing in this voyage is under way.",
};

export function VoyageLogView({ log, show = "everything", act, sample }: {
  log: VoyageLog;
  show?: LogShow;
  act?: LogActions;
  /** The log is sample data: what is done here is not kept, and the page says so. */
  sample?: boolean;
}) {
  const ledger = voyageLedger(log);
  const rows = logRows(log, show);
  const wholeIdeas = show === "under-way" ? [] : log.ideas;
  const wholeReady = (log.ready ?? []).filter((r) => show === "everything" || (show === "needs-you" && r.waits === "you"));
  const figures: [number, string][] = [
    [ledger.online, ledger.online === 1 ? "stage online" : "stages online"],
    [ledger.quoted, "with a quotation"],
    [ledger.placed, "placed, not yet online"],
    [ledger.underWay, "under way"],
    [ledger.ideas, ledger.ideas === 1 ? "idea" : "ideas"],
  ];
  return <main className="vlog">
    <header className="vlog-head">
      <div>
        <p className="vlog-meta">{[log.slug, voyageDates(log), log.witness].filter(Boolean).join(" · ")}</p>
        <h1 className="vlog-title">{log.title}</h1>
      </div>
      <a className="vlog-public" href={`/voyage/${log.slug}`}>Public page</a>
    </header>
    {sample && act && <p className="vlog-sample">Sample data. Placing a fragment here shows what will happen and saves nothing.</p>}
    {(log.notices ?? []).map((notice) => <p className="vlog-sample" key={notice}>{notice}</p>)}
    <dl className="vlog-ledger">
      {figures.map(([n, label]) => <div key={label}><dt>{label}</dt><dd data-quiet={n === 0 || undefined}>{n}</dd></div>)}
    </dl>

    {wholeIdeas.length > 0 && <section className="vlog-whole" aria-label="Ideas for the voyage as a whole">
      <span className="vlog-lab">{wholeIdeas.length === 1 ? "1 idea" : `${wholeIdeas.length} ideas`} for the voyage as a whole, bound to no stage</span>
      <div className="vlog-whole-notes">{wholeIdeas.map((idea) => <Idea idea={idea} key={idea.id} />)}</div>
    </section>}

    {wholeReady.length > 0 && <section className="vlog-whole" aria-label="Drafts for the voyage as a whole">
      <span className="vlog-lab">{wholeReady.length === 1 ? "1 draft" : `${wholeReady.length} drafts`} for the voyage as a whole, bound to no stage</span>
      {wholeReady.map((draft) => <Ready draft={draft} key={draft.id} />)}
    </section>}

    {!rows.some((row) => row.kind === "stage") && wholeIdeas.length === 0 && wholeReady.length === 0 && <p className="vlog-nothing">{NOTHING[show]}</p>}

    <ol className="vlog-log">
      {rows.map((row) => row.kind === "stage" ? <Stage stage={row.stage} act={act} key={row.stage.seq} />
        : <li className="vlog-fold" key={`fold-${row.stages[0].seq}`}>
          <details>
            <summary><span><b>{row.range}</b> {row.places} · {row.reason}</span></summary>
            <ol>{row.stages.map((stage) => <Stage stage={stage} act={act} key={stage.seq} />)}</ol>
          </details>
        </li>)}
    </ol>
  </main>;
}

/** Ideas that belong to no voyage yet. `null` when the read failed: said, not shown as "none". */
export function NewVoyagesView({ ideas }: { ideas: LogIdea[] | null }) {
  return <main className="vlog">
    <header className="vlog-head">
      <div>
        <p className="vlog-meta">{ideas === null ? "not read" : ideas.length === 1 ? "1 idea with no voyage" : `${ideas.length} ideas with no voyage`}</p>
        <h1 className="vlog-title">New voyages</h1>
      </div>
    </header>
    <p className="vlog-lede">Proposals for a voyage the atlas does not have yet. They have no stage to sit beside, so they wait here.</p>
    {ideas === null ? <p className="vlog-nothing">The Desk could not reach the data plane, so the ideas are not shown. Load the page again in a moment.</p>
      : ideas.length === 0 ? <p className="vlog-nothing">No idea is waiting for a voyage of its own.</p>
      : <div className="vlog-whole-notes">{ideas.map((idea) => <Idea idea={idea} key={idea.id} />)}</div>}
  </main>;
}
