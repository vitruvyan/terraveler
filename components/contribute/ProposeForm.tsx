"use client";

import Link from "next/link";
import { useState } from "react";
import { alreadyTold } from "@/lib/alreadyTold";
import Sent from "./Sent";
import { post, useKept } from "./useKept";

const KINDS = [
  { kind: "voyage", label: "A voyage", ask: "Who travelled, and where?", hint: "For example: Zheng He, across the Indian Ocean, from 1405" },
  { kind: "place", label: "A place or a people", ask: "Which place, or which people?", hint: "For example: Lapulapu and Mactan, as told from the shore" },
  { kind: "theme", label: "A theme", ask: "What connects several voyages?", hint: "For example: scurvy, or how they found longitude" },
  { kind: "other", label: "Something else", ask: "What is missing?", hint: "One line is enough" },
] as const;
/** Asked for on a page of its own: what happens after a yes is not the same. */
const WORLD = { kind: "world", label: "An imaginary world", ask: "Which book, poem or myth?", hint: "Only its title. For example: Utopia" } as const;

type Draft = { kind: string; title: string; why: string; evidence: string };
const BLANK: Draft = { kind: "voyage", title: "", why: "", evidence: "" };

/** `world`: the form asks for a world to draw, and nothing else. `worlds`: that page is open. */
export default function ProposeForm({ world = false, worlds = false, title = "" }: { world?: boolean; worlds?: boolean; title?: string }) {
  const blank = world ? { ...BLANK, kind: WORLD.kind, title } : BLANK;
  const [draft, setDraft] = useState<Draft>(blank);
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [problem, setProblem] = useState("");
  const [back, setBack] = useState(false);
  const keep = useKept<Partial<Draft>>("propose", (kept) => { setDraft({ ...blank, ...kept, ...(world ? { kind: WORLD.kind } : kept.kind === WORLD.kind && { kind: BLANK.kind }) }); setBack(true); });
  const set = (part: Partial<Draft>) => { setDraft((d) => ({ ...d, ...part })); setProblem(""); };

  const kind = world ? WORLD : KINDS.find((k) => k.kind === draft.kind) ?? KINDS[0];
  const known = kind.kind === "voyage" ? alreadyTold(draft.title) : null;

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (draft.title.trim().length < 4 || draft.why.trim().length < 10) {
      setProblem("Write a line for the first question and a sentence or two for the second.");
      return;
    }
    setState("sending");
    const result = await post("/api/chartroom/propose", { category: kind.kind, title: draft.title, why: draft.why, evidence: draft.evidence });
    if (result === "signin") return keep(draft);
    setState(result === "sent" ? "sent" : "writing");
    if (result !== "sent") setProblem(result.error);
  }

  if (state === "sent")
    return <Sent title={draft.title} again={() => { setDraft(world ? { ...blank, title: "" } : BLANK); setBack(false); setState("writing"); }}>Propose something else</Sent>;

  return (
    <form className="ct-form" onSubmit={send} noValidate>
      {!world && <fieldset>
        <legend>What is it?</legend>
        <div className="ct-kinds">
          {KINDS.map((k) => (
            <button key={k.kind} type="button" className="tp-action is-secondary" aria-pressed={k === kind} onClick={() => set({ kind: k.kind })}>{k.label}</button>
          ))}
          {worlds && <Link className="tp-action is-secondary" href="/contribute?mode=propose&kind=world">{WORLD.label}</Link>}
        </div>
      </fieldset>}
      <div>
        <label htmlFor="ct-title">{kind.ask}</label>
        <p id="ct-title-hint">{kind.hint}</p>
        <input id="ct-title" type="text" maxLength={180} aria-describedby="ct-title-hint" value={draft.title} onChange={(e) => set({ title: e.target.value })} />
        <div role="status">
          {known && <p className="ct-near">Already in the atlas: <Link href={known.href} target="_blank">{known.title}</Link>. If you mean something else, go on.</p>}
        </div>
      </div>
      <div>
        <label htmlFor="ct-why">{world ? "What journey does it tell?" : "Why should it be here?"}</label>
        <p id="ct-why-hint">{world ? "Who wrote it and when, then the places it passes through, in order." : "A few sentences, in your own words."}</p>
        <textarea id="ct-why" rows={5} maxLength={4000} aria-describedby="ct-why-hint" value={draft.why} onChange={(e) => set({ why: e.target.value })} />
      </div>
      <div>
        <label htmlFor="ct-evidence">{world ? "Where can we read it?" : "Where could we read about it?"}</label>
        <p id="ct-evidence-hint">{world ? "A link to the text, out of copyright or openly licensed. Leave it empty if you do not know." : "A book, a link, a library. Leave it empty if you do not know."}</p>
        <textarea id="ct-evidence" rows={2} maxLength={1000} aria-describedby="ct-evidence-hint" value={draft.evidence} onChange={(e) => set({ evidence: e.target.value })} />
      </div>
      <div className="ct-send">
        <button type="submit" className="tp-action" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send it in"}</button>
        {problem ? <p role="alert">{problem}</p> : <p>{back ? "Here is what you wrote. Send it when you are ready." : "If you are not signed in, you will be asked to. What you wrote will wait for you."}</p>}
      </div>
    </form>
  );
}
