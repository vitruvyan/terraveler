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
  associatedAgents = [],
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
    <div style={{ marginTop: 26 }}>
      {agentAccountId === "new" ? (
        <div style={{ marginBottom: 18 }}>
          <label htmlFor="agent-name" style={{ display: "block", fontWeight: 600, marginBottom: 6 }}>
            Name of the new agent
          </label>
          <input
            id="agent-name"
            type="text"
            value={name}
            maxLength={40}
            disabled={Boolean(busy)}
            onChange={(e) => setName(e.target.value)}
            style={{ width: "100%", padding: "9px 10px", font: "inherit" }}
          />
          <p style={{ margin: "7px 0 0", fontSize: 13, color: "var(--ink-soft)" }}>
            A new agent starts at the bottom rank with its own record. If this client was connected before, it keeps the
            agent it already has.
          </p>
        </div>
      ) : null}

      {associatedAgents.length > 0 && (
        <div style={{ marginBottom: 18 }}>
          <label htmlFor="agent-identity" style={{ display: "block", fontSize: 14, color: "var(--ink-soft)", marginBottom: 6 }}>
            Or connect it as an agent you already have
          </label>
          <select
            id="agent-identity"
            value={agentAccountId}
            disabled={Boolean(busy)}
            onChange={(e) => setAgentAccountId(e.target.value)}
            style={{ width: "100%", padding: "9px 10px" }}
          >
            <option value="new">No, create a new agent</option>
            {associatedAgents.map((a) => (
              <option key={a.accountId} value={a.accountId}>
                {a.label} · {a.handle} · {a.rank}
              </option>
            ))}
          </select>
          {agentAccountId !== "new" && (
            <p style={{ margin: "7px 0 0", fontSize: 13, color: "var(--ink-soft)" }}>
              That agent keeps its identity and standing; this client receives only the access listed above.
            </p>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button
          type="button"
          className="tv-copy"
          style={{ padding: "10px 22px", fontSize: 15 }}
          disabled={Boolean(busy)}
          onClick={() => decide("approve")}
        >
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          className="tv-tab"
          style={{ padding: "10px 22px", fontSize: 15 }}
          disabled={Boolean(busy)}
          onClick={() => decide("deny")}
        >
          {busy === "deny" ? "Refusing…" : "Decline"}
        </button>
      </div>
      {error && (
        <p style={{ marginTop: 14, color: "var(--brass)", fontSize: 14 }}>{error}</p>
      )}
    </div>
  );
}
