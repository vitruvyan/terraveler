"use client";

import { useState } from "react";
import { libraryIn, type Shelf } from "@/lib/sourceShelf";
import CopyForAgent from "./CopyForAgent";
import Sent from "./Sent";
import { post, useKept } from "./useKept";

const BLANK = { name: "", where: "", language: "", why: "" };
type Draft = typeof BLANK;

export default function SourceForm({ shelves }: { shelves: Shelf[] }) {
  const [draft, setDraft] = useState(BLANK);
  const [state, setState] = useState<"writing" | "sending" | "sent">("writing");
  const [problem, setProblem] = useState("");
  const [back, setBack] = useState(false);
  const keep = useKept<Partial<Draft>>("source", (kept) => { setDraft({ ...BLANK, ...kept }); setBack(true); });
  const set = (part: Partial<Draft>) => { setDraft((d) => ({ ...d, ...part })); setProblem(""); };
  const known = libraryIn(`${draft.name} ${draft.where}`, shelves);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (draft.name.trim().length < 4 || draft.where.trim().length < 4) {
      setProblem("We need at least its name and where to find it.");
      return;
    }
    setState("sending");
    const result = await post("/api/chartroom/source", draft);
    if (result === "signin") return keep(draft);
    setState(result === "sent" ? "sent" : "writing");
    if (result !== "sent") setProblem(result.error);
  }

  if (state === "sent")
    return <Sent title={draft.name} again={() => { setDraft(BLANK); setBack(false); setState("writing"); }}>Suggest another</Sent>;

  return (
    <form className="ct-form" onSubmit={send} noValidate>
      <div>
        <label htmlFor="ct-name">What is it called?</label>
        <p id="ct-name-hint">And who wrote it or keeps it, if you know.</p>
        <input id="ct-name" type="text" maxLength={180} aria-describedby="ct-name-hint" value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        <div role="status">
          {known && <p className="ct-near">We already read there: <strong>{known}</strong>. If you mean one book or map inside it, go on and say which.</p>}
        </div>
      </div>
      <div className="ct-pair">
        <div>
          <label htmlFor="ct-where">Where is it?</label>
          <p id="ct-where-hint">A link or a shelf mark.</p>
          <input id="ct-where" type="text" inputMode="url" autoCapitalize="none" maxLength={600} aria-describedby="ct-where-hint" value={draft.where} onChange={(e) => set({ where: e.target.value })} />
        </div>
        <div>
          <label htmlFor="ct-language">In which language?</label>
          <p id="ct-language-hint">Leave it empty if unsure.</p>
          <input id="ct-language" type="text" maxLength={80} aria-describedby="ct-language-hint" value={draft.language} onChange={(e) => set({ language: e.target.value })} />
        </div>
      </div>
      <div>
        <label htmlFor="ct-help">What would it help with?</label>
        <p id="ct-help-hint">A voyage, a place, a doubt.</p>
        <textarea id="ct-help" rows={3} maxLength={2000} aria-describedby="ct-help-hint" value={draft.why} onChange={(e) => set({ why: e.target.value })} />
      </div>
      <div className="ct-send">
        <button type="submit" className="tp-action" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Send it to the editor"}</button>
        <CopyForAgent what="source">Or let your agent look for one</CopyForAgent>
        {problem ? <p role="alert">{problem}</p> : <p>{back ? "Here is what you wrote. Send it when you are ready." : "If you are not signed in, you will be asked to. What you wrote will wait for you."}</p>}
      </div>
    </form>
  );
}
