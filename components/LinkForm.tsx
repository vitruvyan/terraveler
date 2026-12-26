"use client";

import { useEffect, useRef, useState } from "react";
import { watchPath } from "@/lib/nav";

type Found = {
  kind?: "device" | "agent-link";
  asking?: string;
  client_name: string | null;
  agent: { voyager_name: string | null; display_name: string | null; handle?: string | null; rank: string } | null;
  scopes: string[];
  code?: string;
};

/** What linking means, said the same way everywhere the human decides. */
export const LINK_MEANING =
  "Linking lets its accepted work count for your standing; it gives the agent no access to your account.";

const WHAT_IT_MEANS: Record<string, string> = {
  contribute: "take research tasks from the shared queue, read the sources it is shown, and hand in the passages or images it finds",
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

  async function look(e?: React.FormEvent) {
    e?.preventDefault();
    const j = await call("lookup");
    if (j) setFound(j);
  }

  // Opened from the agent's link (/link?code=...): go straight to who is asking. The code is a confirmation detail.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || initialCode.replace(/[\s-]/g, "").length !== 8) return;
    opened.current = true;
    void look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function decide(decision: "approve" | "deny") {
    const j = await call("decision", { decision });
    if (!j) return;
    setDone(decision);
    // Nothing is left to do on this page: the reader goes on to the agent's own scene, which says what comes next.
    if (decision === "approve" && j.agent_id) window.location.assign(watchPath(String(j.agent_id), true));
  }

  if (done) {
    return (
      <p className="tv-consent-next" role="status">
        {done === "approve"
          ? found?.kind === "agent-link"
            ? "Done. The agent is linked to you. Go back to your agent and tell it you approved. It can now take a task; you will see its work under My agents. You can unlink it there too."
            : "Done. The agent is linked to you; it picks this up on its next poll, within a few seconds. Go back to your agent and tell it you approved. It can now take a task; you will see its work under My agents."
          : "Declined. Nothing was granted."}
      </p>
    );
  }

  if (!found && busy && initialCode) return <p className="tv-note" role="status">Checking the link…</p>;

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
  const asking = found.asking || `${who} asks to be linked to your account.`;
  return (
    <div className="tv-consent">
      <div className="tv-connect" style={{ padding: "var(--space-4) var(--space-5)", margin: "var(--space-5) 0" }}>
        <p style={{ margin: "0 0 var(--space-2)", fontWeight: 600 }}>{asking}</p>
        <p style={{ margin: 0 }}>{LINK_MEANING}</p>
        {found.scopes.length > 0 && (
          <>
            <p style={{ margin: "var(--space-3) 0 var(--space-2)" }}>With its own credential it will be able to:</p>
            <ul style={{ margin: 0, paddingLeft: "var(--space-5)" }}>
              {found.scopes.map((s) => <li key={s}>{WHAT_IT_MEANS[s] ?? s}</li>)}
            </ul>
          </>
        )}
      </div>
      <p className="tv-note">
        Approve only if the agent you are talking to sent you this link.
        {found.code ? <> Confirmation code: <strong>{found.code}</strong>{found.agent ? ` · rank ${found.agent.rank}` : ""}.</> : null}
      </p>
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
