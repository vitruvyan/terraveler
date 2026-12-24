"use client";
import { useLayoutEffect, useRef, useState } from "react";
import DeskRail, { type VoyageChoice, type Waiting } from "./DeskRail";
import { VoyageLogView, type LogActions } from "./VoyageLog";
import { logDay, placeIdea, replaceWithIdea, setIdeaAside, voyageCounts, type LogShow, type VoyageLog } from "@/lib/deskVoyage";

/* The voyage page with the editor's hand in it. It holds the log, so that
   placing a fragment moves it on the page at once: out of the margin, into its
   slot, with the steps still to come printed under it. The figures of the
   filter row and of the ledger are counted from the same log, so they move
   with it.

   `placing` says where a decision goes. Only "fixture" exists: the log is
   sample data, the outcome is worked out here by the rules in lib/deskVoyage,
   and nothing is saved. The backend's place verdict takes its place when it
   lands; the page says which of the two it is. */

export default function VoyageRoom({ log: initial, show, waiting, voyages, placing }: {
  log: VoyageLog;
  show: LogShow;
  waiting?: Waiting;
  voyages?: VoyageChoice;
  placing?: "fixture";
}) {
  const [log, setLog] = useState(initial);
  const [filled, setFilled] = useState<number[]>([]);
  const [notes, setNotes] = useState<Record<number, string[]>>({});
  const [status, setStatus] = useState("");
  const room = useRef<HTMLDivElement>(null);
  /* Where the note stood when the button was pressed, for the fragment to start from. */
  const landing = useRef<{ id: number; from: DOMRect } | null>(null);

  useLayoutEffect(() => {
    const move = landing.current;
    landing.current = null;
    const slot = move && room.current?.querySelector<HTMLElement>(`[data-placement="${move.id}"]`);
    if (!move || !slot) return;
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

  const act: LogActions | undefined = placing ? {
    filled,
    notes,
    place(seq, ideaId) {
      const result = placeIdea(log, seq, ideaId, "you", new Date().toISOString());
      if (result.outcome === "slot_filled") {
        setFilled((ids) => (ids.includes(ideaId) ? ids : [...ids, ideaId]));
        setStatus(`Idea #${ideaId} was not placed: stage ${seq} already has that field.`);
        return;
      }
      if (result.outcome !== "placed") return;
      const from = room.current?.querySelector(`[data-idea="${ideaId}"]`)?.getBoundingClientRect();
      landing.current = from ? { id: ideaId, from } : null;
      setLog(result.log);
      note(seq, `#${ideaId} placed by you · ${today()}`);
      setStatus(`Idea #${ideaId} placed in stage ${seq}. It is not online yet.`);
    },
    replace(seq, ideaId) {
      setLog(replaceWithIdea(log, seq, ideaId));
      note(seq, `#${ideaId} is now a draft for your decision · ${today()}`);
      setStatus(`Idea #${ideaId} is now a draft for your decision in stage ${seq}.`);
    },
    aside(seq, ideaId) {
      setLog(setIdeaAside(log, seq, ideaId));
      note(seq, `#${ideaId} set aside, not for this stage · ${today()}`);
      setStatus(`Idea #${ideaId} set aside: not for stage ${seq}.`);
    },
  } : undefined;

  return <DeskRail active="voyages" show={show} waiting={waiting} counts={voyageCounts(log)} voyages={voyages}>
    <div className="vlog-room" ref={room}>
      <VoyageLogView log={log} show={show} act={act} sample={placing === "fixture"} />
      <p className="vlog-status" role="status">{status}</p>
    </div>
  </DeskRail>;
}
