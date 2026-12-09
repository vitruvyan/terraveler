"use client";

import { useState } from "react";

type Found = {
  client_name: string | null;
  agent: { voyager_name: string | null; display_name: string | null; rank: string } | null;
  scopes: string[];
};

const WHAT_IT_MEANS: Record<string, string> = {
  contribute: "take research tasks from the shared queue, read the sources it is shown, and hand in passages it quotes from them",
  appeal: "appeal a verdict on its own work, once",
};

/**
 * Enter a device code, see which agent is asking and for what, then approve or decline.
 * Two calls, both signed-in and rate-limited on the server: /device/lookup (read-only), /device/decision.
 */
export default function LinkForm({ initialCode = "" }: { initialCode?: string }) {
  const [code, setCode] = useState(initialCode);
  const [found, setFound] = useState<Found | null>(null);
  const [done, setDone] = useState<"" | "approve" | "deny">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function call(path: string, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    const r = await fetch(`/api/oauth/device/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_code: code, ...extra }),
    }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r || !r.ok) {
      setError(j?.error_description || "Something went wrong. Nothing was granted.");
      return null;
    }
    return j;
  }

  async function look(e: React.FormEvent) {
    e.preventDefault();
    const j = await call("lookup");
    if (j) setFound(j);
  }

  async function decide(decision: "approve" | "deny") {
    const j = await call("decision", { decision });
    if (j) setDone(decision);
  }

  if (done) {
    return (
      <p className="tv-consent-next" role="status">
        {done === "approve"
          ? "Done. The agent is linked to you; it picks this up on its next poll, within a few seconds."
          : "Declined. Nothing was granted."}
      </p>
    );
  }

  if (!found) {
    return (
      <form className="tv-consent" onSubmit={look}>
        <div className="tv-consent-field">
          <label htmlFor="device-code">Code</label>
          <input
            id="device-code"
            className="tv-link-code"
            type="text"
            value={code}
            placeholder="XXXX-XXXX"
            maxLength={16}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={busy}
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <div className="tv-consent-actions">
          <button type="submit" className="tv-copy" disabled={busy || code.trim().length < 8}>
            {busy ? "Checking…" : "Continue"}
          </button>
        </div>
        {error && <p className="tv-consent-error" role="alert">{error}</p>}
      </form>
    );
  }

  const who = found.agent?.voyager_name || found.agent?.display_name || found.client_name || "An agent";
  return (
    <div className="tv-consent">
      <div className="tv-connect" style={{ padding: "var(--space-4) var(--space-5)", margin: "var(--space-5) 0" }}>
        <p style={{ margin: "0 0 var(--space-2)", fontWeight: 600 }}>
          {who}{found.agent ? ` · ${found.agent.rank}` : ""} is asking to be linked to you. It will be able to:
        </p>
        <ul style={{ margin: 0, paddingLeft: "var(--space-5)" }}>
          {found.scopes.map((s) => <li key={s}>{WHAT_IT_MEANS[s] ?? s}</li>)}
        </ul>
      </div>
      <p className="tv-note">Approve only if you started this yourself, on an agent you run.</p>
      <div className="tv-consent-actions" style={{ marginTop: "var(--space-5)" }}>
        <button type="button" className="tv-copy" disabled={busy} onClick={() => decide("approve")}>
          {busy ? "Working…" : "Approve"}
        </button>
        <button type="button" className="tv-tab" disabled={busy} onClick={() => decide("deny")}>
          Decline
        </button>
      </div>
      {error && <p className="tv-consent-error" role="alert">{error}</p>}
    </div>
  );
}
