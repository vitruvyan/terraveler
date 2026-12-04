"use client";

import { useState } from "react";

type AgentOption = {
  accountId: number;
  agentId: string;
  label: string;
  handle: string;
  rank: string;
};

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

  async function decide(decision: "approve" | "deny") {
    setBusy(decision);
    setError("");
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
    });
    const j = await r.json().catch(() => ({}));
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
