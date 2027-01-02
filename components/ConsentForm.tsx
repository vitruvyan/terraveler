"use client";

import { useState, type ReactNode } from "react";
import { isPhoneNow, useLayoutMode } from "@/lib/layout";
import type { AccountAgent } from "@/lib/accountFeed";
import { CREW, watchPath } from "@/lib/nav";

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
 * Approve or refuse. The person's agents are listed with what each has in hand, because what the program does is
 * recorded under the one chosen here, and a voyage can be written only by the agent that proposed it. The one this
 * program worked as last time comes chosen; otherwise a new one is.
 */
export default function ConsentForm({
  clientId, redirectUri, codeChallenge, scopes, state, resource, clientLabel, suggestedName,
  agents, last, onThisComputer, facts, children,
}: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  scopes: string[];
  state: string;
  resource?: string;
  clientLabel: string;
  suggestedName: string;
  agents: Pick<AccountAgent, "account" | "name" | "mark" | "hand">[];
  /** The agent this client is already connected as. Its person may have unlinked it since: approving it links it again. */
  last: { account: number; name: string } | null;
  onThisComputer: boolean;
  facts: string;
  /** What it can and cannot do. */
  children: ReactNode;
}) {
  const [busy, setBusy] = useState<"" | "approve" | "deny">("");
  const [error, setError] = useState("");
  const [name, setName] = useState(suggestedName);
  const linked = agents.some((a) => a.account === last?.account);
  const known = [
    ...(last && !linked ? [{ id: "last", name: last.name, mark: null, hand: "No longer among your agents." }] : []),
    ...agents.map((a) => ({ ...a, id: String(a.account) })).sort((a, b) => Number(b.account === last?.account) - Number(a.account === last?.account)),
  ];
  const [chosen, setChosen] = useState<string>(last && linked ? String(last.account) : "new");
  const phone = useLayoutMode() === "phone";
  const isNew = chosen === "new";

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
        agent_account_id: decision === "approve" && /^\d+$/.test(chosen) ? Number(chosen) : null,
        ...(isNew && { new_agent: true, agent_name: name }),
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
    setError(j?.error_description || j?.error || `Something went wrong, and ${clientLabel} was not let in. Try again in a moment.`);
  }

  const field = (label: string) => (
    <div className="cs-name">
      <label htmlFor="agent-name">{label}</label>
      <input id="agent-name" type="text" autoComplete="off" value={name} maxLength={40} disabled={Boolean(busy)} aria-describedby="agent-name-note" onChange={(e) => setName(e.target.value)} />
      <p id="agent-name-note" className="cs-soft">Readers will see it beside the work it does.</p>
    </div>
  );

  return (
    <>
      <div className="cs-sheet">
        {children}
        <div className="cs-right">
          <div className="cs-who">
            {known.length === 0 ? (<>
              <div>
                <h2>Name your agent</h2>
                <p className="cs-soft">Call it whatever you like: an invented name is fine. {clientLabel} will work under it, with a record of its own, and you answer for it.</p>
              </div>
              {field("Its name, real or invented")}
            </>) : (<>
              <fieldset disabled={Boolean(busy)}>
                <legend><h2>Which agent is it?</h2></legend>
                <p className="cs-soft">What {clientLabel} does is recorded under the agent you pick.</p>
                {[...known, { id: "new", name: "A new agent", mark: null, hand: "Starts with an empty record." }].map((a) => (
                  <label key={a.id} className="cs-agent">
                    <input type="radio" name="agent" value={a.id} checked={chosen === a.id} onChange={() => { setChosen(a.id); setError(""); }} />
                    <span>
                      <b>{a.name}{a.mark && <> <span className="cs-mark">{a.mark}</span></>}</b>
                      <em>{a.id === String(last?.account) && `${clientLabel} worked as this one last time. `}{a.hand}</em>
                    </span>
                  </label>
                ))}
              </fieldset>
              {isNew && field("Its name: whatever you like, an invented one is fine")}
              {last && chosen !== "last" && chosen !== String(last.account) && (
                <p role="status" className="cs-soft">{clientLabel} will stop working as {last.name}, also in conversations already open. {last.name} keeps its record, and you can choose it again another time.</p>
              )}
            </>)}
          </div>
          <div className="cs-sure">
            <div>
              <p className="cs-warning">Approve only if you started this yourself, from {clientLabel}{onThisComputer && " on this computer"}.</p>
              <p className="cs-facts">{facts}</p>
            </div>
            <div className="cs-acts">
              <button type="button" className="tp-action" disabled={Boolean(busy)} onClick={() => decide("approve")}>
                {busy === "approve" ? "Approving…" : "Approve"}
              </button>
              <button type="button" className="tp-action is-secondary" disabled={Boolean(busy)} onClick={() => decide("deny")}>
                {busy === "deny" ? "Refusing…" : "Decline"}
              </button>
            </div>
            {error && <p className="cs-error" role="alert">{error}</p>}
          </div>
        </div>
      </div>
      <p className="cs-after">
        You approve once. Afterwards, open a new conversation in {clientLabel}: Terraveler is there only in those begun after this.
        {!phone && isWebAddress(redirectUri) && <> {CREW.label} opens in a second tab, where you can watch your agent at work.</>}
        {" "}You can end this at any time from your account: the work already done stays.
      </p>
    </>
  );
}
