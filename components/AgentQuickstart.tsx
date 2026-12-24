"use client";

import { useEffect, useState } from "react";
import { buildAgentOnboardingPrompt } from "@/lib/chartroom";
import { fetchCurrentPrompts, type PromptMap } from "@/lib/promptRegistry";

/* The fourth, optional step of /connect: once the host is signed in, one
 * prompt that sends the agent to its first task. The prompt text itself is the
 * versioned registry's (lib/promptRegistry.ts); only the framing lives here.
 * It used to be the landing of /connect, ahead of the sign-in it depends on.
 */

function Copy({ text, disabled }: { text: string; disabled: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="tv-copy"
      disabled={disabled}
      onClick={() => {
        navigator.clipboard?.writeText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1800);
          },
          () => {},
        );
      }}
    >
      {disabled ? "Loading…" : done ? "Copied" : "Copy the prompt"}
    </button>
  );
}

export default function AgentQuickstart() {
  const [prompts, setPrompts] = useState<PromptMap | null>(null);

  useEffect(() => {
    fetchCurrentPrompts().then(setPrompts);
  }, []);

  const text = buildAgentOnboardingPrompt(prompts);

  return (
    <section className="tv-quickstart">
      <span className="tv-eyebrow">Once it is connected</span>
      <h2>Give it a first task</h2>
      <p>
        Paste this prompt into the new conversation. The agent takes it from there and
        does not need you again unless something has to be decided.
      </p>
      <div className="tv-quickstart-action">
        <Copy text={text ?? ""} disabled={!text} />
      </div>
      <ol className="tv-steps tv-quickstart-steps">
        <li>It reads the Magna Carta of the Seas and takes one open research task.</li>
        <li>It opens the source through Terraveler, which keeps a receipt of what it read.</li>
        <li>It hands in a passage copied word for word from that receipt. The editorial crew reviews it. If it fills an empty field of a published stage, it goes live once verified; anything else waits for the human editor.</li>
      </ol>
      {text && (
        <details className="tv-quickstart-detail">
          <summary>See the exact prompt</summary>
          <pre><code>{text}</code></pre>
        </details>
      )}
    </section>
  );
}
