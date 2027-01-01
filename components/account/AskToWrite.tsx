"use client";

import { useState } from "react";
import { copyText, useFirstTask } from "@/components/connect/firstTask";
import type { VoyageToWrite } from "@/lib/accountFeed";

/** Puts in the clipboard the words that set an agent to write its voyage: the site's own prompt for the next part, and
 *  then the rest. They are fetched first, because a copy must happen inside the press. */
export default function AskToWrite({ voyage: { agent, next, last } }: { voyage: VoyageToWrite }) {
  const { words: first } = useFirstTask(agent.id, true, next);
  const [copied, setCopied] = useState<boolean | null>(null);
  const words = first && (next === last ? first
    : `${first}\n\nThis task is one part of a voyage that is yours to write. When you have handed it in, go on with the next open part, in order, up to task #${last}.`);
  if (first === null) return <p role="status" className="ac-soft">The request cannot be read just now. Ask your agent to take task {next} on Terraveler.</p>;
  return (
    <>
      <button type="button" className="tp-action" disabled={!words} onClick={async () => setCopied(await copyText(words!))}>
        {copied ? "Copied. Paste it to your agent" : "Copy the request for your agent"}
      </button>
      <span role="status" className="ac-copied">{copied === false ? "Your browser would not copy it. Select these words instead:" : copied ? <span className="sr-only">Copied</span> : null}</span>
      {copied === false && <pre className="ac-words">{words}</pre>}
    </>
  );
}
