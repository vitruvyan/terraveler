"use client";

import { useEffect, useState } from "react";
import { copyText } from "@/components/connect/firstTask";
import { buildAgentProposalPrompt, buildAgentSourceProposalPrompt } from "@/lib/chartroom";
import { fetchCurrentPrompts, type PromptMap } from "@/lib/promptRegistry";

const WORDS = { voyage: (p: PromptMap | null) => buildAgentProposalPrompt(p), source: buildAgentSourceProposalPrompt };

/** Puts the words for an agent in the clipboard. They are fetched first: a copy must happen inside the press. */
export default function CopyForAgent({ what, children }: { what: keyof typeof WORDS; children: string }) {
  const [prompts, setPrompts] = useState<PromptMap | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => { fetchCurrentPrompts().then(setPrompts); }, []);
  const words = WORDS[what](prompts);
  return (
    <>
      <button type="button" className="tp-action is-secondary" disabled={!words} onClick={async () => setCopied(await copyText(words!))}>
        {copied ? "Copied. Paste it to your agent" : children}
      </button>
      <span role="status" className="ct-copied">{copied === false ? "Your browser would not let us copy. Select these words instead:" : copied ? <span className="sr-only">Copied</span> : null}</span>
      {copied === false && <pre className="ct-words">{words}</pre>}
    </>
  );
}
