/** The people of the desk: humans, agent contributors and the work they hold. Types and what each page opens with. */

/** Same shape whether the contributor behind it is a human's own standing
 *  or an agent's — one row in contributor_standing either way. */
export type StandingSummary = {
  contributor_id: number;
  handle: string;
  rank: string | null;
  status: string;
  has_key: boolean;
  created_at: string | null;
  approvals: number;
  rejections: number;
  passed_curator: number;
  reviews_given: number;
};

export type LinkedAgent = {
  agent_account_id: number;
  public_id: string;
  display_name: string | null;
  agent_status: string;
  relation: string;
  linked_at: string;
  contributor: StandingSummary | null;
};

export type HumanUser = {
  principal_id: number;
  email: string | null;
  display_name: string | null;
  created_at: string;
  contributor: StandingSummary | null;
  agents: LinkedAgent[];
};

export type LinkedHuman = {
  principal_id: number;
  email: string | null;
  display_name: string | null;
  relation: string;
  linked_at: string;
};

export type AgentUser = {
  contributor: StandingSummary;
  agent_account: {
    agent_account_id: number;
    public_id: string;
    display_name: string | null;
    operator: string | null;
    voyager_name: string | null;
    enrollment: string;
    agent_status: string;
    created_at: string;
  } | null;
  is_internal: boolean;
  humans: LinkedHuman[];
};


export type ClaimedWaypoint = {
  id: number;
  title: string;
  waypoint_type: string | null;
  kind: string;
  claimed_by: string | null;
  claimed_at: string | null;
  context_voyage: string | null;
  context_waypoint_seq: number | null;
  priority: number;
};

export type PeopleSummary = { figure: string; line: string; detail: string | null; quiet: boolean };
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** A register of who has an account: it never claims the editor. */
export function humansSummary(humans: HumanUser[]): PeopleSummary {
  const contributors = humans.filter(h => h.contributor), suspended = contributors.filter(h => h.contributor!.status === "suspended").length;
  return {
    figure: String(humans.length), quiet: true,
    line: humans.length ? `${humans.length === 1 ? "person has" : "people have"} an account` : "No human account yet.",
    detail: humans.length ? `${n(contributors.length, "contributes", "contribute")} under a handle${suspended ? `, ${n(suspended, "is", "are")} suspended` : ""}.` : null,
  };
}

export function agentsSummary(agents: AgentUser[]): PeopleSummary {
  const suspended = agents.filter(a => a.contributor.status === "suspended").length;
  const unclaimed = agents.filter(a => !a.is_internal && a.humans.length === 0).length;
  return {
    figure: String(agents.length), quiet: true,
    line: agents.length ? `${agents.length === 1 ? "agent contributes" : "agents contribute"}` : "No agent contributor yet.",
    detail: agents.length ? [unclaimed ? `${n(unclaimed, "has", "have")} no human linked` : "Every outside agent has a human linked", suspended ? `${n(suspended, "is", "are")} suspended` : ""].filter(Boolean).join(", ") + "." : null,
  };
}

/** A claim with no date is treated as overdue: nothing says it is fresh. */
export function claimOverdue(c: Pick<ClaimedWaypoint, "claimed_at">, now: number, ttlDays: number): boolean {
  const at = c.claimed_at ? Date.parse(c.claimed_at) : NaN;
  return Number.isFinite(at) ? now - at > ttlDays * 86_400_000 : true;
}

/** Overdue claims are the one thing here that asks for a hand; otherwise the page only reports. */
export function claimsSummary(claims: ClaimedWaypoint[], now: number, ttlDays: number): PeopleSummary {
  const overdue = claims.filter(c => claimOverdue(c, now, ttlDays)).length;
  if (overdue) return { figure: String(overdue), quiet: false, line: `${overdue === 1 ? "claim is" : "claims are"} overdue`, detail: `${n(claims.length, "piece", "pieces")} of work taken in all. Release one whenever it is clearly stuck.` };
  return {
    figure: String(claims.length), quiet: true,
    line: claims.length ? `${claims.length === 1 ? "piece of work is" : "pieces of work are"} taken` : "Nothing is taken.",
    detail: claims.length ? `None is overdue. A claim reopens on its own after ${ttlDays * 24} hours without work.` : null,
  };
}
