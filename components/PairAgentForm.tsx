"use client";

import { useState } from "react";

/** A one-time token comes from the agent itself; it is proof of consent from the
 * agent identity, not a password the human is expected to keep. */
export default function PairAgentForm() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);

  async function pair() {
    if (!token.trim()) return;
    // A short code (XXXX-XXXX) is the one-step link: the human sees who is asking at /link and approves there.
    const short = token.toUpperCase().replace(/[\s-]+/g, "");
    if (/^[BCDFGHJKLMNPQRSTVWXZ]{8}$/.test(short)) {
      window.location.href = `/link?code=${short.slice(0, 4)}-${short.slice(4)}`;
      return;
    }
    setBusy(true);
    setMessage("");
    setOk(false);
    const r = await fetch("/api/account/agents/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link_token: token.trim() }),
    });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) {
      setMessage(j?.error || "The association did not go through.");
      return;
    }
    setOk(true);
    setToken("");
    setMessage(`You now answer for ${j.display_name || j.handle || j.agent_id}. Its rank is ${j.standing || "unchanged"} for now.`);
    setTimeout(() => window.location.reload(), 900);
  }

  return (
    <div className="tv-connect" style={{ marginTop: 22, padding: "16px 18px" }}>
      <strong>Answer for an existing agent</strong>
      <p style={{ margin: "var(--space-2) 0 var(--space-3)", color: "var(--ink-soft)", fontSize: "var(--step--1)" }}>
        Usually the agent gives you a link to open instead; this box is the fallback. Paste the code
        (XXXX-XXXX) or the one-time token the agent gave you. It records that you answer for
        that agent; it does not hand over its identity, and it gives no host access
        to your account.
      </p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input
          type="text"
          value={token}
          autoComplete="off"
          spellCheck={false}
          aria-label="Agent link code or one-time token"
          placeholder="XXXX-XXXX or one-time token"
          onChange={(e) => setToken(e.target.value)}
          style={{ flex: "1 1 300px", minWidth: 220, padding: "9px 11px" }}
        />
        <button
          type="button"
          className="tv-copy"
          disabled={busy || !token.trim()}
          onClick={pair}
        >
          {busy ? "Associating…" : "Associate agent"}
        </button>
      </div>
      {message && (
        <p style={{ margin: "10px 0 0", fontSize: 13, color: ok ? "inherit" : "var(--brass)" }}>
          {message}
        </p>
      )}
    </div>
  );
}
