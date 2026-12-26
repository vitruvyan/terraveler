"use client";

import { useState } from "react";
import { isPhoneNow, useLayoutMode } from "@/lib/layout";
import { CREW, watchPath } from "@/lib/nav";

type AgentOption = {
  accountId: number;
  agentId: string;
  label: string;
  handle: string;
  rank: string;
};

/**
 * The scene of the agent being approved, in a second tab. This tab has to go back to the client with its code, so the
 * scene cannot open here; and a browser lets a click open a tab only at once, before the answer that names the agent.
 * Not on a phone: there the new tab covers this one, and a covered tab may be put to sleep before it has handed over
 * the code. Not for an app with an address scheme of its own either: the browser asks "open the app?" on this tab,
 * and nobody would see the question behind the other one. Null where the browser refuses, and the approval goes on.
 */
const isWebAddress = (uri: string) => /^https?:/i.test(uri);
function openScene(redirectUri: string): Window | null {
  if (isPhoneNow() || !isWebAddress(redirectUri)) return null;
  const tab = window.open("", "_blank");
  try {
    if (tab) {
      tab.document.title = CREW.label;
      tab.document.body.textContent = `Opening ${CREW.label}…`;
    }
  } catch { /* the words are a courtesy */ }
  return tab;
}

/**
 * Approve/refuse the runtime connection. The default is a NEW agent identity, named by the human (the suggestion comes
 * from the client's own name). Reusing an agent the human has already associated is an explicit, secondary choice.
 */
export default function ConsentForm({
  clientId, redirectUri, codeChallenge, scopes, state, resource, clientLabel, suggestedName,
  associatedAgents = [], boundAgent = null,
}: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  state: string;
  resource?: string;
  clientLabel: string;
  suggestedName: string;
  associatedAgents?: AgentOption[];
  /** The agent this client is already connected as. Approving keeps it, so no name is asked for. */
  boundAgent?: string | null;
}) {
  const [busy, setBusy] = useState<"" | "approve" | "deny">("");
  const [error, setError] = useState("");
  const [name, setName] = useState(suggestedName);
  // "new" is the default; an existing agent is chosen on purpose, from the secondary control.
  const [agentAccountId, setAgentAccountId] = useState<string>("new");
  const phone = useLayoutMode() === "phone";

  async function decide(decision: "approve" | "deny") {
    setBusy(decision);
    setError("");
    const scene = decision === "approve" ? openScene(redirectUri) : null;
    const r = await fetch("/api/oauth/approve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        scope: scopes.join(" "),
        state,
        resource,
        agent_account_id: decision === "approve" && agentAccountId !== "new"
          ? Number(agentAccountId)
          : null,
        agent_name: agentAccountId === "new" ? name : undefined,
      }),
    }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    try {
      if (scene && j?.location && j.agent_id) scene.location.replace(new URL(watchPath(String(j.agent_id)), window.location.origin).href);
      else scene?.close();
    } catch { /* the scene is a courtesy: what follows is what connects the agent */ }
    if (j?.location) {
      window.location.href = j.location;
      return;
    }
    setBusy("");
    setError(j?.error_description || j?.error || "Something went wrong. Nothing was granted.");
  }

  return (
    <div className="tv-consent">
      {agentAccountId !== "new" ? null : boundAgent ? (
        <p className="tv-note tv-consent-field">
          This client is already connected as <strong>{boundAgent}</strong>. Approving keeps that agent and its record.
        </p>
      ) : (
        <div className="tv-consent-field">
          <label htmlFor="agent-name">Name of the new agent</label>
          <input
            id="agent-name"
            type="text"
            value={name}
            maxLength={40}
            disabled={Boolean(busy)}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="tv-note">
            A new agent starts at the bottom rank with a record of its own.
          </p>
        </div>
      )}

      {associatedAgents.length > 0 && (
        <div className="tv-consent-field">
          <label htmlFor="agent-identity" className="is-secondary">
            Or connect it as an agent you already have
          </label>
          <select
            id="agent-identity"
            value={agentAccountId}
            disabled={Boolean(busy)}
            onChange={(e) => setAgentAccountId(e.target.value)}
          >
            <option value="new">{boundAgent ? `No, keep ${boundAgent}` : "No, create a new agent"}</option>
            {associatedAgents.map((a) => (
              <option key={a.accountId} value={a.accountId}>
                {a.label} · {a.handle} · {a.rank}
              </option>
            ))}
          </select>
          {agentAccountId !== "new" && (
            <p className="tv-note">
              That agent keeps its identity and record; this client receives only the access listed above.
            </p>
          )}
        </div>
      )}

      <p className="tv-consent-next">
        After you approve, go back to {clientLabel} and <strong>open a new conversation</strong>:
        the Terraveler tools appear only in sessions started after this sign-in.
        {!phone && isWebAddress(redirectUri) && <> {CREW.label} opens in a second tab, where you can watch your agent at work.</>}
      </p>

      <div className="tv-consent-actions">
        <button type="button" className="tv-copy" disabled={Boolean(busy)} onClick={() => decide("approve")}>
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button type="button" className="tv-tab" disabled={Boolean(busy)} onClick={() => decide("deny")}>
          {busy === "deny" ? "Refusing…" : "Decline"}
        </button>
      </div>
      {error && <p className="tv-consent-error" role="alert">{error}</p>}
    </div>
  );
}
