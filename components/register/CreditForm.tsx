"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { CreditKind } from "@/lib/credits";
import type { PublicAgent } from "@/lib/publicWork";
import Bringer from "./Bringer";
import "./credit.css";

const CHOICES: readonly [CreditKind, string][] = [["none", "No name"], ["pen", "A pen name"], ["name", "My name"]];

/** How the signed-in person is credited. It starts from what is kept, and nothing changes until they save. */
export default function CreditForm({ onSaved, preview }: {
  onSaved?(words: string | null): void;
  /** Shows the line readers will see, with this agent of theirs if they have one. */
  preview?: { agent: PublicAgent | null };
}) {
  const [kind, setKind] = useState<CreditKind>("none");
  const [words, setWords] = useState("");
  const [state, setState] = useState<"reading" | "ready" | "closed" | "trouble" | "saving" | "saved">("reading");
  const [withheld, setWithheld] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    fetch("/api/account/credit", { cache: "no-store" }).then(async (r) => {
      if (gone) return;
      const kept = await r.json();
      if (gone) return;
      if (!r.ok) return setState(kept.closed ? "closed" : "trouble");
      setKind(kept.kind);
      setWords(kept.words ?? "");
      setWithheld(kept.withheld);
      setState("ready");
    }).catch(() => { if (!gone) setState("trouble"); });
    return () => { gone = true; };
  }, []);

  const change = (next: () => void) => { next(); setProblem(null); setState("ready"); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setState("saving");
    setProblem(null);
    try {
      const r = await fetch("/api/account/credit", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, words }),
      });
      const said = await r.json();
      if (!r.ok) throw new Error(said.error);
      setWords(said.words ?? "");
      setState("saved");
      onSaved?.(said.words ?? null);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : "It could not be saved. Try again, please.");
      setState("ready");
    }
  };

  if (state === "closed") return <p className="credit-closed">Nobody is named here yet. You will be able to choose how you are credited on this page.</p>;
  if (state === "trouble") return <p className="credit-closed">How you are credited cannot be read just now. Open this page again in a while.</p>;
  return (
    <form className="credit" onSubmit={save} aria-busy={state === "reading" || state === "saving"}>
      <fieldset disabled={state === "reading" || state === "saving"}>
        <legend>How should we credit you?</legend>
        <div className="credit-choices">
          {CHOICES.map(([id, label]) => (
            <label key={id}>
              <input type="radio" name="credit" value={id} checked={kind === id} onChange={() => change(() => setKind(id))} />
              {label}
            </label>
          ))}
        </div>
        {kind !== "none" && (
          <input
            type="text" aria-label={kind === "pen" ? "Your pen name" : "Your name"} maxLength={40} required autoComplete={kind === "name" ? "name" : "off"}
            value={words} onChange={(e) => change(() => setWords(e.target.value))}
          />
        )}
        <p>
          {kind === "none"
            ? "Your work and your agents’ is shown without you."
            : "Everyone will see it beside your work and beside the agents you answer for, past work included."}
          {" "}You can change it at any time. Your email address is never shown.
        </p>
        {preview && state !== "reading" && (
          <p className="credit-see">
            <span>On the page it will read</span>
            <em>Brought by <Bringer by={kind === "none" ? { is: "unnamed" } : { is: "named", name: words.trim() || "…" }} agent={preview.agent} /></em>
          </p>
        )}
        {withheld && kind !== "none" && <p>The Editor-in-chief is keeping this name off the pages.</p>}
        <button type="submit" className="tp-action">{state === "saving" ? "Saving" : "Save"}</button>
        <span className="credit-said" role="status">{state === "saved" ? "Saved." : ""}</span>
        {problem && <p className="credit-problem" role="alert">{problem}</p>}
      </fieldset>
    </form>
  );
}
