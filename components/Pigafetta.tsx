"use client";

import ChatBubble from "@/components/ChatBubble";
import Icon from "@/components/Icon";
import { useCallback, useEffect, useRef, useState } from "react";

/* PIGAFETTA, AS AN INSTRUMENT.
 *
 * He used to be a door of his own: a pill in the bottom-right corner that
 * opened a floating or docked window, which landed on top of the lens panel,
 * and whose × only took him back to the pill. Now he is the last instrument in
 * the rail and speaks inside the same panel as the log and the chart, so there
 * is one place a panel appears and one way to close it.
 *
 * The conversation lives in the experience (usePigafetta), not in the panel,
 * so switching to the log and back does not wipe what was asked. */

type Source = {
  title: string;
  source_url: string | null;
  type: string;
  media_url: string | null;
  credit: string | null;
};
type Msg = { role: "user" | "assistant"; content: string; sources?: Source[] };

/* "Ship's journals" was true of Bougainville and false of Xuanzang, Apollo 11
   or Voyager 2. The record, whatever it was, is what he answers from. */
const GREETING: Msg = {
  role: "assistant",
  content:
    "I am Antonio Pigafetta, chronicler of voyages. Ask me anything about this " +
    "voyage — I answer only from its record and sources, and cite them.",
};

/* Three questions to start with. They were Bougainville's, and they were shown
   on every voyage — which was invisible while the chronicler only ever appeared
   on Bougainville's own map. He sails with all of them now, and "Who was Jeanne
   Barret?" offered on the Sea of Tranquility is a prompt that teaches the
   reader the assistant is not listening. Anything not Bougainville's voyage
   gets openers phrased about THIS voyage's record, which is the one thing every
   voyage in the atlas has. */
const BOUGAINVILLE_SUGGESTIONS = [
  "Why was Tahiti called New Cythera?",
  "What happened in the Strait of Magellan?",
  "Who was Jeanne Barret?",
];

function suggestionsFor(voyage: string, stop: string): string[] {
  if (voyage === "boudeuse-1766") return BOUGAINVILLE_SUGGESTIONS;
  return [
    `What happened at the first ${stop.toLowerCase()}?`,
    "Who kept the record of this voyage?",
    "What went worst on the way?",
  ];
}

function dedupe(sources: Source[]): Source[] {
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const s of sources) {
    const k = s.title || s.source_url || "";
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
  }
  return out.slice(0, 6);
}

export type PigafettaConversation = ReturnType<typeof usePigafetta>;

export function usePigafetta(voyage: string, stop = "Landfall") {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([GREETING]);

  const send = useCallback(
    async (preset?: string) => {
      const q = (preset ?? input).trim();
      if (!q || busy) return;
      setInput("");
      setMsgs((m) => [...m, { role: "user", content: q }]);
      setBusy(true);
      try {
        const r = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q, voyage }),
        });
        const j = await r.json();
        setMsgs((m) => [
          ...m,
          j.error
            ? { role: "assistant", content: "— (" + j.error + ")" }
            : { role: "assistant", content: j.answer, sources: j.sources },
        ]);
      } catch {
        setMsgs((m) => [...m, { role: "assistant", content: "— network error, try again." }]);
      } finally {
        setBusy(false);
      }
    },
    [input, busy, voyage],
  );

  return { input, setInput, busy, msgs, send, suggestions: suggestionsFor(voyage, stop) };
}

/** The conversation, drawn inside whatever panel hosts it. */
export default function PigafettaChat({ convo }: { convo: PigafettaConversation }) {
  const { input, setInput, busy, msgs, send, suggestions } = convo;
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [msgs, busy]);

  return (
    <div className="pig-chat">
      <div className="pig-msgs">
        {msgs.map((m, i) => (
          <div key={i} className={`pig-msg pig-${m.role}`}>
            <ChatBubble content={m.content} />
            {m.sources && m.sources.length > 0 && (
              <div className="pig-sources">
                <span className="pig-src-label">Sources</span>
                {dedupe(m.sources).map((s, j) =>
                  s.source_url ? (
                    <a key={j} href={s.source_url} target="_blank" rel="noreferrer" className="pig-src">
                      {s.type === "image" ? <Icon name="plates" size={13} /> : null}
                      {s.title}
                    </a>
                  ) : (
                    <span key={j} className="pig-src">{s.title}</span>
                  ),
                )}
              </div>
            )}
          </div>
        ))}
        {msgs.length === 1 && !busy && (
          <div className="pig-suggs">
            {suggestions.map((s) => (
              <button key={s} type="button" className="pig-sugg" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {busy && (
          <div className="pig-msg pig-assistant">
            <div className="pig-bubble pig-typing">Pigafetta is consulting the record…</div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="pig-input"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Pigafetta about the voyage…"
          aria-label="Ask Pigafetta"
        />
        <button type="submit" disabled={busy} aria-label="Send">
          →
        </button>
      </form>
    </div>
  );
}
