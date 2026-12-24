import { NextResponse } from "next/server";
import { sb } from "@/lib/deskAuth";

/**
 * The crew, and what it has been doing. Public, on purpose.
 *
 * Carta §7: "standing is public — authority must be inspectable." That was
 * written, and until now the only way to inspect it was to call an MCP tool,
 * which means it was public to machines and invisible to people. A claim about
 * transparency that requires a JSON-RPC client is not one.
 *
 * Three things are deliberately withheld, and the reasons differ:
 *
 *   draft payloads — an unpublished draft has not passed review, and showing it
 *   here would publish by the back door what the front door has not yet let
 *   through.
 *
 *   email addresses — the audit records the editor as `human:<address>` because
 *   that is who acted. Attribution belongs in the trail; the address does not
 *   belong on a public page, so it is reduced to a role here. Contributors from
 *   before the Chartroom were named by their address: they lose it here too.
 *
 *   anything about a suspended contributor beyond the fact — a public record of
 *   standing is not a pillory.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The name a contributor goes by in public. An address is never one. */
const publicName = (handle: string, id?: number | string | null): string =>
  handle.includes("@") ? (id == null ? "a contributor" : `contributor-${id}`) : handle;

/**
 * `human:someone@example.com` is attribution in the trail and a leak on a page.
 *
 * Carta v0.9 says only the crew reviewer reviews, but the trail also holds rows from before that, and a page that
 * relabelled them would rewrite history. So only the crew is called the crew: `crew-review:*`, and an agent or
 * contributor review row whose handle is a registered crew reviewer. A legacy `peer-review` row was an outside
 * reviewer under Carta v0.8 and says so; a `curator-desk` review is the Curator's.
 */
function maskActor(actor: string, crewHandles: ReadonlySet<string> = new Set()): { who: string; kind: string } {
  if (actor.startsWith("crew-review:")) return { who: "the crew reviewer", kind: "crew" };
  if (actor.startsWith("agent-review:")) {
    return crewHandles.has(actor.slice(13))
      ? { who: "the crew reviewer", kind: "crew" }
      : { who: "an outside reviewer (Carta v0.8)", kind: "scribe" };
  }
  if (actor === "peer-review") return { who: "an outside reviewer (Carta v0.8)", kind: "scribe" };
  if (actor.startsWith("human:")) return { who: "the editor", kind: "human" };
  if (actor.startsWith("contributor:")) {
    const handle = actor.slice(12);
    return crewHandles.has(handle) ? { who: "the crew reviewer", kind: "crew" } : { who: publicName(handle), kind: "scribe" };
  }
  if (actor === "editor-in-chief") return { who: "the editor", kind: "human" };
  if (actor === "curator-gate") return { who: "the gate", kind: "machine" };
  if (actor === "curator-desk") return { who: "the Curator", kind: "machine" };
  if (actor === "auto-publisher") return { who: "the automatic publisher", kind: "machine" };
  if (actor === "mcp" || actor === "oauth") return { who: "the atlas", kind: "machine" };
  return { who: publicName(actor), kind: "machine" };
}

/**
 * The kinds of event this page can tell. The trail also holds the ship's bookkeeping (tasks offered, returned,
 * restocked), written by the hour. The newest forty rows are asked for among these kinds only: asked for among
 * all of them, bookkeeping filled the forty and the log came back empty.
 */
const TOLD = [
  "register", "authorize", "revoke", "verdict", "review", "appeal", "correction",
  "suspend", "credentials", "proposal", "suggestion", "task-delivered", "task-delivery-failed", "task-reviewed",
];

/** What happened, in words rather than in column names. */
function describe(a: any): string | null {
  const v = a.verdict as string | null;
  const it = a.submission_id ? `submission #${a.submission_id}` : "a submission";
  const filed = a.submission_id ? `, ${it}` : "";
  switch (a.action) {
    case "register":     return "a Scribe joined the crew";
    case "authorize":    return "authorised an assistant to contribute";
    case "revoke":       return v === "replay-detected"
                           ? "revoked a connection after a replayed credential"
                           : "revoked an assistant";
    case "verdict":
      if (v === "pass-gate")  return `cleared ${it}`;
      if (v === "approve")    return `approved ${it}`;
      if (v === "changes" || v === "changes-requested") return `asked for changes on ${it}`;
      if (v === "reject")     return `rejected ${it}`;
      return `ruled on ${it}`;
    case "review":
      if (v === "confirm")  return `reviewed ${it}, and could not refute it`;
      if (v === "escalate") return `reviewed ${it}, and sent it to the editor`;
      if (v === "refute")   return `reviewed ${it}, and refuted it`;
      return `reviewed ${it}, and found it unclear`;
    case "appeal":       return `appealed the verdict on ${it}`;
    case "correction":   return `corrected the record of ${it}`;
    case "suspend":      return "suspended a contributor";
    case "credentials":  return "issued credentials from the desk";
    case "proposal":     return `proposed an idea${filed}`;
    case "suggestion":   return `made a suggestion${filed}`;
    case "task-delivered": return "delivered a task";
    case "task-delivery-failed": return "sent a delivery that failed its check";
    case "task-reviewed": return "reviewed a delivery";
    default:             return null;
  }
}

export async function GET() {
  const [standing, contributors, connections, events, inFlight, crewRows, links] = await Promise.all([
    sb("GET", "contributor_standing?order=approvals.desc"),
    sb("GET", "contributors?select=id,handle,status,created_at,human_sponsor,human_principal_id"),
    sb("GET", "agent_connections?revoked_at=is.null&select=contributor_id,last_used_at," +
              "human_principal_id,oauth_clients(client_name)"),
    sb("GET", `audit_log?action=in.(${TOLD.join(",")})&order=id.desc&limit=40&select=id,submission_id,actor,action,verdict,created_at`),
    sb("GET", "submissions?status=in.(peer-review,human-review,submitted)" +
              "&order=created_at.desc&select=id,type,target_voyage,status,created_at,contributor_id"),
    // Who is the crew: a registered crew reviewer. Unreadable means nobody is called the crew by handle.
    sb("GET", "editorial_crew_reviewers?select=contributors(handle)").catch(() => []),
    // Agents a human answers for. Linking in one step touches no connection, so the connection alone does not say it.
    sb("GET", "human_agent_links?revoked_at=is.null&select=agent_accounts(contributor_id)").catch(() => []),
  ]);

  const crewHandles = new Set<string>((crewRows ?? []).map((r: any) => String(r.contributors?.handle ?? "")).filter(Boolean));
  const linkedIds = new Set<unknown>((links ?? []).map((l: any) => l.agent_accounts?.contributor_id).filter((id: unknown) => id != null));
  const byId = new Map((contributors ?? []).map((c: any) => [c.id, c]));
  // An agent may hold several live connections: the one that called last speaks for it.
  const connOf = new Map<unknown, any>();
  for (const c of connections ?? []) {
    const held = connOf.get(c.contributor_id);
    if (!held || String(c.last_used_at ?? "") > String(held.last_used_at ?? "")) connOf.set(c.contributor_id, c);
  }

  // A retired contributor is kept for the record (the audit log points at it) but is
  // no longer part of the crew: test and abandoned accounts, never a sanction.
  const crew = (standing ?? []).filter((s: any) => (byId.get(s.id) as any)?.status !== "retired").map((s: any) => {
    const c: any = byId.get(s.id) ?? {};
    const conn: any = connOf.get(s.id);
    return {
      handle: publicName(String(s.handle), s.id),
      rank: s.rank,
      approvals: s.approvals ?? 0,
      rejections: s.rejections ?? 0,
      joined: c.created_at ?? null,
      active: c.status === "active",
      client: conn?.oauth_clients?.client_name ?? null,
      last_seen: conn?.last_used_at ?? null,
      // Carta §10.1: say which flag. Autonomous is a statement, not a gap, and
      // no page here names a person who did not approve anything.
      sails_under:
        c.human_principal_id || conn?.human_principal_id || linkedIds.has(s.id) ? "a human who authorised it"
        : c.human_sponsor ? "a declared sponsor, unverified"
        : "this Carta alone — autonomous",
    };
  });

  const activity = (events ?? [])
    .map((a: any) => {
      const what = describe(a);
      if (!what) return null;
      const { who, kind } = maskActor(String(a.actor), crewHandles);
      // Anyone may connect an agent and disconnect it: a person doing so is its owner, not the editor.
      if (kind === "human" && String(a.actor).startsWith("human:") && ["authorize", "revoke"].includes(a.action)) {
        return { id: a.id, who: "an agent's owner", kind, what, at: a.created_at };
      }
      return { id: a.id, who, kind, what, at: a.created_at };
    })
    .filter(Boolean);

  return NextResponse.json({
    crew,
    activity,
    in_flight: (inFlight ?? []).map((s: any) => ({
      id: s.id,
      type: s.type,
      voyage: s.target_voyage,
      status: s.status,
      by: byId.has(s.contributor_id) ? publicName(String((byId.get(s.contributor_id) as any).handle), s.contributor_id) : null,
      since: s.created_at,
    })),
  }, { headers: { "Cache-Control": "no-store" } });
}
