"use client";
import { useState } from "react";
import { CLAIM_TTL_DAYS } from "@/lib/agentCapabilities";
import { agentsSummary, claimOverdue, claimsSummary, humansSummary, type AgentUser, type ClaimedWaypoint, type HumanUser, type PeopleSummary } from "@/lib/deskPeople";

/* Who works at the desk, and what they hold: humans, agent contributors and
   claimed work, in the night register. Styled by PeoplePages.css, imported
   where these are mounted. */
export const RANKS = ["cabin-boy", "deckhand", "navigator", "captain", "admiral"];
type Standing = (id: number, action: string, rank?: string) => void;

function Head({ verb, s }: { verb: string; s: PeopleSummary }) {
  return <header className="ppl-head">
    <h1 className="desk-verb">{verb}</h1>
    <p className="ppl-count"><span className="ppl-figure" data-quiet={s.quiet}>{s.figure}</span><span className="ppl-line">{s.line}</span></p>
    {s.detail && <p className="ppl-detail">{s.detail}</p>}
  </header>;
}
function StandingButton({ status, id, busy, onStanding }: { status: string; id: number; busy: boolean; onStanding?: Standing }) {
  return status === "active"
    ? <button className="desk-btn ppl-danger" type="button" disabled={busy || !onStanding} onClick={() => onStanding?.(id, "suspend")}>Suspend</button>
    : <button className="desk-btn desk-btn-primary" type="button" disabled={busy || !onStanding} onClick={() => onStanding?.(id, "reactivate")}>Reactivate</button>;
}
const Record = ({ c }: { c: { approvals: number; rejections: number; reviews_given: number } }) =>
  <span className="ppl-meta">{c.approvals} approved · {c.rejections} rejected · {c.reviews_given} {c.reviews_given === 1 ? "review" : "reviews"}</span>;

export function DeskHumans({ humans, busy = false, onRevoke, onStanding }: {
  humans: HumanUser[]; busy?: boolean; onRevoke?: (principalId: number, agentAccountId: number) => void; onStanding?: Standing;
}) {
  return <section className="ppl">
    <Head verb="Human contributors" s={humansSummary(humans)} />
    <ul className="ppl-list">
      {humans.map(h => <li key={h.principal_id} className="ppl-row" data-status={h.contributor?.status ?? "reader"}>
        <div className="ppl-main">
          <span className="ppl-name">{h.display_name || h.email || `principal #${h.principal_id}`}</span>
          {h.display_name && h.email && <span className="ppl-meta">{h.email}</span>}
          {h.contributor
            ? <><span className="ppl-standing"><b>{h.contributor.handle}</b> · {h.contributor.rank ?? "no rank"} · <span className="ppl-status">{h.contributor.status}</span></span><Record c={h.contributor} /></>
            : <span className="ppl-quiet">Reader only: no handle, no contributions.</span>}
        </div>
        <div className="ppl-links">
          <span className="ppl-label">Linked agents</span>
          {h.agents.length === 0 ? <span className="ppl-quiet">None</span> : <ul>
            {h.agents.map(a => <li key={a.agent_account_id}>
              <span>{a.display_name ?? a.public_id} <span className="ppl-meta">{a.agent_status}</span></span>
              <button className="ppl-link" type="button" disabled={busy || !onRevoke} onClick={() => onRevoke?.(h.principal_id, a.agent_account_id)}>Revoke link</button>
            </li>)}
          </ul>}
        </div>
        <div className="ppl-actions">{h.contributor && <StandingButton status={h.contributor.status} id={h.contributor.contributor_id} busy={busy} onStanding={onStanding} />}</div>
      </li>)}
    </ul>
  </section>;
}

export function DeskAgents({ agents, busy = false, onStanding }: { agents: AgentUser[]; busy?: boolean; onStanding?: Standing }) {
  const [rankPick, setRankPick] = useState<Record<number, string>>({});
  return <section className="ppl">
    <Head verb="Agent contributors" s={agentsSummary(agents)} />
    <ul className="ppl-list">
      {agents.map(a => {
        const c = a.contributor, picked = rankPick[c.contributor_id] ?? c.rank ?? "cabin-boy";
        return <li key={c.contributor_id} className="ppl-row" data-status={c.status}>
          <div className="ppl-main">
            <span className="ppl-name">{a.agent_account?.display_name ?? a.agent_account?.voyager_name ?? c.handle}</span>
            {a.agent_account && <span className="ppl-meta">{a.agent_account.public_id}</span>}
            <span className="ppl-standing"><span className="ppl-status">{c.status}</span>
              {a.is_internal && <> · <span title="The ship's own instrument, not a Scribe">internal</span></>}
              {!a.agent_account && <> · <span title="Registered before agent accounts existed; it cannot sign in to the MCP server">legacy, no sign-in</span></>}
            </span>
            <Record c={c} />
          </div>
          <div className="ppl-links">
            <span className="ppl-label">Human</span>
            {a.humans.length === 0 ? <span className="ppl-quiet">{a.is_internal ? "The desk" : "No human linked"}</span>
              : <ul>{a.humans.map(h => <li key={h.principal_id}><span>{h.display_name || h.email}</span></li>)}</ul>}
          </div>
          <div className="ppl-actions">
            <label className="ppl-rank"><span className="ppl-label">Rank</span>
              <select className="desk-input" value={picked} onChange={e => setRankPick({ ...rankPick, [c.contributor_id]: e.target.value })}>
                {RANKS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            {(rankPick[c.contributor_id] ?? c.rank) !== c.rank
              ? <button className="desk-btn desk-btn-primary" type="button" disabled={busy || !onStanding} onClick={() => onStanding?.(c.contributor_id, "set-rank", picked)}>Set rank</button> : null}
            <StandingButton status={c.status} id={c.contributor_id} busy={busy} onStanding={onStanding} />
          </div>
        </li>;
      })}
    </ul>
  </section>;
}

export function DeskClaims({ claims, busy = false, onRelease, now = Date.now() }: {
  claims: ClaimedWaypoint[]; busy?: boolean; onRelease?: (id: number, title: string) => void; now?: number;
}) {
  return <section className="ppl">
    <Head verb="Claimed work" s={claimsSummary(claims, now, CLAIM_TTL_DAYS)} />
    <ul className="ppl-list">
      {claims.map(c => {
        const overdue = claimOverdue(c, now, CLAIM_TTL_DAYS);
        return <li key={c.id} className="ppl-row ppl-claim" data-status={overdue ? "overdue" : "held"}>
          <div className="ppl-main">
            <span className="ppl-name">{c.title}</span>
            <span className="ppl-meta">{c.waypoint_type ?? c.kind}{c.context_voyage ? ` · ${c.context_voyage}#${c.context_waypoint_seq}` : ""} · held by {c.claimed_by ?? "unknown"} · {c.claimed_at ? `since ${new Date(c.claimed_at).toISOString().slice(0, 16).replace("T", " ")} UTC` : "date not recorded"}</span>
            {overdue && <span className="ppl-standing"><span className="ppl-status">Overdue</span></span>}
          </div>
          <div className="ppl-actions"><button className="desk-btn ppl-danger" type="button" disabled={busy || !onRelease} onClick={() => onRelease?.(c.id, c.title)}>Release</button></div>
        </li>;
      })}
    </ul>
    <p className="ppl-foot">A claim reopens on its own after {CLAIM_TTL_DAYS * 24} hours without work, but only when someone next claims or lists work. Release one by hand whenever it is clearly stuck.</p>
  </section>;
}
