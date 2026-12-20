import { deskHref } from "@/lib/deskPlaces";
import {
  logDay, logRows, placementActive, placementEnded, placementSteps, stageGaps, voyageDates, voyageLedger,
  type LogIdea, type LogPlacement, type LogPlate, type LogShow, type LogStage, type VoyageLog,
} from "@/lib/deskVoyage";
import "./VoyageLog.css";

/* The voyage as a ship's log. The stages run down the column; under each, its
   content sits in layers by the state it is really in, and an idea nobody has
   ruled on is a pencil note in the margin beside the stage it would change.
   Position answers "is this part of the voyage?", so no label has to.

   The view itself only draws. Where it is given `act`, an idea bound to a
   stage and a field carries the editor's two buttons; VoyageRoom holds what
   they do. Without it a note only links to the queue. */

/** What the editor can do from a margin, and what has already happened there. */
export type LogActions = {
  place: (seq: number, ideaId: number) => void;
  replace: (seq: number, ideaId: number) => void;
  aside: (seq: number, ideaId: number) => void;
  /** Ideas whose slot was found taken when the editor tried to place them. */
  filled: number[];
  /** What became of the ideas that left a margin, by stage. */
  notes: Record<number, string[]>;
};

const FIELD: Record<string, string> = { narration: "narration", quotation: "quotation", plate: "plate" };

/** The mono line of a plate: institution, licence, date, source. All four, or the plate is not online. */
function PlateCredit({ plate }: { plate: LogPlate }) {
  return <span className="vlog-credit">{[plate.credit, plate.license, plate.date, plate.source].filter(Boolean).join(" · ")}</span>;
}

function Slot({ state, plate, alt }: { state: "empty" | "placed" | "online"; plate?: LogPlate | null; alt?: string }) {
  return <div className="vlog-slot" data-state={state}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {plate?.url ? <img src={plate.url} alt={alt ?? plate.caption} loading="lazy" /> : state === "empty" ? "No plate" : state === "online" ? "Image unavailable" : "File not fetched yet"}
  </div>;
}

function Steps({ placement }: { placement: LogPlacement }) {
  return <ol className="vlog-steps">
    {placementSteps(placement).map((step) => <li key={step.text} data-mark={step.mark} aria-current={step.mark === "now" ? "step" : undefined}>{step.text}</li>)}
  </ol>;
}

function Placement({ placement }: { placement: LogPlacement }) {
  const ended = placementEnded(placement);
  if (ended) return <div className="vlog-layer vlog-gap"><span className="vlog-lab">Idea #{placement.ideaId} · {FIELD[placement.field]}</span>{ended}</div>;
  const online = placement.state === "online";
  const body = <>
    <span className="vlog-badge" data-state={online ? "online" : "placed"}>{online ? "Online" : "Placed · not yet online"}</span>
    <p>{placement.plate?.caption ?? placement.summary}</p>
    {online && placement.plate ? <PlateCredit plate={placement.plate} /> : <Steps placement={placement} />}
  </>;
  if (placement.field !== "plate") return <div className="vlog-layer" data-state={online ? "online" : "placed"} data-placement={placement.ideaId} tabIndex={-1}>{body}</div>;
  return <div className="vlog-plate" data-placement={placement.ideaId} tabIndex={-1}>
    <Slot state={online ? "online" : "placed"} plate={placement.plate} alt={placement.summary} />
    <div className="vlog-cap">{body}</div>
  </div>;
}

function Idea({ idea, seq, act }: { idea: LogIdea; seq?: number; act?: LogActions }) {
  const who = [`Idea #${idea.id}`, idea.by, logDay(idea.at)].filter(Boolean).join(" · ");
  /* Only an idea that names its stage and its field can take a slot. */
  const can = act && seq !== undefined && idea.field ? { act, seq, field: idea.field } : null;
  const filled = can?.act.filled.includes(idea.id);
  return <article className="vlog-idea" data-idea={idea.id}>
    <span className="vlog-lab">{who}</span>
    <p className="vlog-hand">{idea.proposal}</p>
    {idea.note && <p>{idea.note}</p>}
    {can && filled && <p className="vlog-filled">This stage already has a {FIELD[can.field]}. Replacing it is a draft for you to decide, and never goes online on its own.</p>}
    {can && <div className="vlog-acts">
      {filled ? <button type="button" className="vlog-btn" data-primary="true" onClick={() => can.act.replace(can.seq, idea.id)}>Replace it</button>
        : <button type="button" className="vlog-btn" data-primary="true" onClick={() => can.act.place(can.seq, idea.id)}>Place it here</button>}
      <button type="button" className="vlog-btn" onClick={() => can.act.aside(can.seq, idea.id)}>Not for this stage</button>
    </div>}
    <a href={deskHref("voyages", "needs-you", { submission: String(idea.id) })}>Open the proposal</a>
  </article>;
}

function Stage({ stage, act }: { stage: LogStage; act?: LogActions }) {
  const notes = act?.notes[stage.seq] ?? [];
  const gaps = stageGaps(stage);
  const { narration, quotation, plate } = stage.online;
  /* A plate carries its six fields or it is not shown as online. */
  const plateOnline = plate && plate.caption && plate.credit && plate.license && plate.source && plate.date ? plate : null;
  const plateAsked = !plateOnline && stage.ideas.some((i) => i.field === "plate") && !stage.placements.some((p) => p.field === "plate" && placementActive(p));
  return <li className="vlog-entry" id={`stage-${stage.seq}`}>
    <div className="vlog-stage">
      <span className="vlog-seq">{String(stage.seq).padStart(2, "0")}</span>
      <div>
        <h2 className="vlog-place">{stage.place}
          <small>{[stage.date ?? "date not set", stage.certainty].join(" · ")}</small>
        </h2>
        {narration && <div className="vlog-layer" data-state="online"><span className="vlog-lab">Online · narration</span><p>{narration}</p></div>}
        {quotation && <div className="vlog-layer" data-state="online">
          <span className="vlog-lab">Online · quotation</span>
          <blockquote>{quotation.text}</blockquote>
          {quotation.citation && <span className="vlog-credit">{quotation.citation}</span>}
        </div>}
        {plateOnline && <div className="vlog-plate">
          <Slot state="online" plate={plateOnline} />
          <div className="vlog-cap"><span className="vlog-badge" data-state="online">Online</span><p>{plateOnline.caption}</p><PlateCredit plate={plateOnline} /></div>
        </div>}
        {stage.ready.map((draft) => <div className="vlog-layer" data-state="ready" key={draft.id}>
          <span className="vlog-lab">Ready · {FIELD[draft.field]} · {draft.waits === "you" ? "waiting for you"
            : draft.vetoEnds ? `veto window closes ${logDay(draft.vetoEnds)}` : "in the veto window"}</span>
          <p>{draft.summary}</p>
          <a href={deskHref("voyages", "needs-you", { submission: String(draft.id) })}>{draft.waits === "you" ? "Decide" : "Read it"}</a>
        </div>)}
        {stage.tasks.map((task) => <div className="vlog-layer" data-state="work" key={task.id}>
          <span className="vlog-lab">Under way · {task.kind} #{task.id} · {task.holder ? `held by ${task.holder}` : "open, no agent yet"}</span>
          <p>{task.summary}</p>
        </div>)}
        {stage.placements.map((placement) => <Placement placement={placement} key={`${placement.ideaId}-${placement.field}`} />)}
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
    <dl className="vlog-ledger">
      {figures.map(([n, label]) => <div key={label}><dt>{label}</dt><dd data-quiet={n === 0 || undefined}>{n}</dd></div>)}
    </dl>

    {wholeIdeas.length > 0 && <section className="vlog-whole" aria-label="Ideas for the voyage as a whole">
      <span className="vlog-lab">{wholeIdeas.length === 1 ? "1 idea" : `${wholeIdeas.length} ideas`} for the voyage as a whole, bound to no stage</span>
      <div className="vlog-whole-notes">{wholeIdeas.map((idea) => <Idea idea={idea} key={idea.id} />)}</div>
    </section>}

    {!rows.some((row) => row.kind === "stage") && wholeIdeas.length === 0 && <p className="vlog-nothing">{NOTHING[show]}</p>}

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

/** Ideas that belong to no voyage yet. */
export function NewVoyagesView({ ideas }: { ideas: LogIdea[] }) {
  return <main className="vlog">
    <header className="vlog-head">
      <div>
        <p className="vlog-meta">{ideas.length === 1 ? "1 idea" : `${ideas.length} ideas`} with no voyage</p>
        <h1 className="vlog-title">New voyages</h1>
      </div>
    </header>
    <p className="vlog-lede">Proposals for a voyage the atlas does not have yet. They have no stage to sit beside, so they wait here.</p>
    {ideas.length === 0 ? <p className="vlog-nothing">No idea is waiting for a voyage of its own.</p>
      : <div className="vlog-whole-notes">{ideas.map((idea) => <Idea idea={idea} key={idea.id} />)}</div>}
  </main>;
}
