"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import DeskRail, { type VoyageChoice, type Waiting } from "./DeskRail";
import { VoyageLogView, type LogActions } from "./VoyageLog";
import { logDay, placeIdea, replaceWithIdea, voyageCounts, withdrawPlaced, type LogShow, type VoyageLog } from "@/lib/deskVoyage";
import { browserSend, sendPlace, sendWithdraw, type WriteOutcome } from "@/lib/deskVoyageWrite";

/* The voyage page with the editor's hand in it.

   `placing` says where a decision goes.

   "live": the log was read from the backend, and a decision is sent to it
   (lib/deskVoyageWrite). The page then reads the voyage again and draws what
   the backend recorded; it works nothing out for itself. A refusal is said
   where the button was pressed and changes nothing.

   "fixture": the specimen page. The log is sample data, the outcome is worked
   out here by the rules in lib/deskVoyage, and nothing is sent or saved.

   Without `placing` the page only reads: the placements migration is missing.

   Either way a fragment that takes its slot moves there from where its note
   stood, so the move is the answer to the button. */

export default function VoyageRoom({ log: given, show, waiting, voyages, placing }: {
  log: VoyageLog;
  show: LogShow;
  waiting?: Waiting;
  voyages?: VoyageChoice;
  placing?: "live" | "fixture";
}) {
  const router = useRouter();
  const [sample, setSample] = useState(given);
  /* The live log is whatever the page last read; only the specimen keeps one of its own. */
  const log = placing === "fixture" ? sample : given;
  const [filled, setFilled] = useState<number[]>([]);
  const [notes, setNotes] = useState<Record<number, string[]>>({});
  const [said, setSaid] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [withdrawing, setWithdrawing] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const room = useRef<HTMLDivElement>(null);
  /* Where the note stood when the button was pressed, for the fragment to start from. */
  const landing = useRef<{ id: number; from: DOMRect } | null>(null);

  useLayoutEffect(() => {
    const move = landing.current;
    const slot = move && room.current?.querySelector<HTMLElement>(`[data-placement="${move.id}"]`);
    if (!move || !slot) return;
    landing.current = null;
    const to = slot.getBoundingClientRect();
    slot.style.setProperty("--land-x", `${move.from.left - to.left}px`);
    slot.style.setProperty("--land-y", `${move.from.top - to.top}px`);
    slot.style.setProperty("--land-s", String(to.width ? move.from.width / to.width : 1));
    slot.dataset.landing = "true";
    slot.addEventListener("animationend", () => { delete slot.dataset.landing; }, { once: true });
    /* The button that was pressed is gone; the reader is taken to what it made. */
    slot.focus({ preventScroll: true });
  }, [log]);

  const note = (seq: number, text: string) => setNotes((all) => ({ ...all, [seq]: [...(all[seq] ?? []), text] }));
  const today = () => logDay(new Date().toISOString());
  const say = (ideaId: number, text: string) => { setSaid((all) => ({ ...all, [ideaId]: text })); setStatus(text); };
  const liftFrom = (ideaId: number) => {
    const from = room.current?.querySelector(`[data-idea="${ideaId}"]`)?.getBoundingClientRect();
    landing.current = from ? { id: ideaId, from } : null;
  };

  /* One decision at a time: send it, say what the Desk answered, and read the voyage again where the answer calls for it. */
  async function decide(ideaId: number, send: () => Promise<WriteOutcome>): Promise<WriteOutcome> {
    setBusy(ideaId);
    const outcome = await send();
    setBusy(null);
    say(ideaId, outcome.message);
    if (outcome.kind !== "placed") landing.current = null;
    if (outcome.reread) router.refresh();
    return outcome;
  }

  const shared = { filled, notes, said, busy, withdrawing, askWithdraw: setWithdrawing };

  const live: LogActions = {
    ...shared,
    async place(seq, ideaId) {
      const idea = log.stages.find((s) => s.seq === seq)?.ideas.find((i) => i.id === ideaId);
      liftFrom(ideaId);
      const outcome = await decide(ideaId, () => sendPlace(browserSend, ideaId, { field: idea?.field }));
      if (outcome.kind === "slot_filled") setFilled((ids) => (ids.includes(ideaId) ? ids : [...ids, ideaId]));
    },
    async replace(seq, ideaId) {
      const idea = log.stages.find((s) => s.seq === seq)?.ideas.find((i) => i.id === ideaId);
      if (!idea?.field) return;
      liftFrom(ideaId);
      await decide(ideaId, () => sendPlace(browserSend, ideaId, { field: idea.field, mode: "replace" }));
    },
    async withdraw(_seq, ideaId, reason) {
      const outcome = await decide(ideaId, () => sendWithdraw(browserSend, ideaId, reason));
      if (outcome.kind === "withdrawn") setWithdrawing(null);
    },
  };

  const fixture: LogActions = {
    ...shared,
    place(seq, ideaId) {
      const result = placeIdea(sample, seq, ideaId, "you", new Date().toISOString());
      if (result.outcome === "slot_filled") {
        setFilled((ids) => (ids.includes(ideaId) ? ids : [...ids, ideaId]));
        setStatus(`Idea #${ideaId} was not placed: stage ${seq} already has that field.`);
        return;
      }
      if (result.outcome !== "placed") return;
      liftFrom(ideaId);
      setSample(result.log);
      note(seq, `#${ideaId} placed by you · ${today()}`);
      setStatus(`Idea #${ideaId} placed in stage ${seq}. It is not online yet.`);
    },
    replace(seq, ideaId) {
      liftFrom(ideaId);
      setSample(replaceWithIdea(sample, seq, ideaId, "you", new Date().toISOString()));
      note(seq, `#${ideaId} placed as a commission, waiting for you · ${today()}`);
      setStatus(`Idea #${ideaId} is now a commission in stage ${seq}. Its draft waits for your decision; nothing goes online on its own.`);
    },
    withdraw(seq, ideaId, reason) {
      if (!reason.trim()) return;
      setSample(withdrawPlaced(sample, seq, ideaId, reason.trim()));
      setWithdrawing(null);
      note(seq, `#${ideaId} withdrawn by you · ${today()}`);
      setStatus(`The placement of idea #${ideaId} is withdrawn.`);
    },
  };

  const act = placing === "live" ? live : placing === "fixture" ? fixture : undefined;

  return <DeskRail active="voyages" show={show} waiting={waiting} counts={voyageCounts(log)} voyages={voyages}>
    <div className="vlog-room" ref={room}>
      <VoyageLogView log={log} show={show} act={act} sample={placing === "fixture"} />
      <p className="vlog-status" role="status">{status}</p>
    </div>
  </DeskRail>;
}
