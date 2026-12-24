"use client";

import { useEffect, useState } from "react";
import SiteHeader from "@/components/SiteHeader";
import { DeskHeading } from "@/components/desk/Quarterdeck";
import SubmissionQueue, { type VerdictFeedback } from "@/components/desk/SubmissionQueue";
import DeskRail from "@/components/desk/DeskRail";
import AgentTeam from "@/components/desk/AgentTeam";
import EditorialProjects from "@/components/desk/EditorialProjects";
import { deskHref, deskShow, type DeskPlace, type DeskWaiting } from "@/lib/deskPlaces";
import EditorialWorkspace from "@/components/desk/EditorialWorkspace";
import ContentCatalogue from "@/components/desk/ContentCatalogue";
import "@/components/desk/DeskHome.css";
import "@/components/desk/ContentCatalogue.css";
import "@/components/desk/SubmissionQueue.css";
import SourcesHead from "@/components/desk/SourcesHead";
import "@/components/desk/SourcesRoom.css";
import { DeskActivity, DeskAnalytics } from "@/components/desk/LedgerPages";
import "@/components/desk/LedgerPages.css";
import type { DeskContent } from "@/lib/deskContent";
import { decisionQueues, type DeskSubmission } from "@/lib/deskPresentation";
import "./editorial.css";
import {
  PendingSourceProposals, SourceDossier, ReverificationStatus,
  type PendingProposal, type ResolvedDecision, type DossierEndpoint,
  type EndpointDossierEntry, type EndpointContext, type MaterialDrift,
  ApprovalOutcomes,
  type ApprovalOutcome,
} from "@/components/desk/SourceGovernance";
import type { PromptVersion } from "@/components/desk/PromptRegistry";
import PromptRoom from "@/components/desk/PromptRoom";
import "@/components/desk/PromptRoom.css";
import { DeskAgents, DeskClaims, DeskHumans } from "@/components/desk/PeoplePages";
import "@/components/desk/PeoplePages.css";
import "@/components/desk/EditorialWorkspace.css";
import type { AgentUser, ClaimedWaypoint, HumanUser } from "@/lib/deskPeople";
import type { PromptKey } from "@/lib/promptRegistry";
import { PENDING_STATUSES } from "@/lib/deskEscalation";

type Sub = DeskSubmission;

type SubGroups = { needs_verdict: Sub[]; peer_review: Sub[]; history: Sub[] };
const EMPTY_SUB_GROUPS: SubGroups = { needs_verdict: [], peer_review: [], history: [] };

type Demand = { id: number; query: string; hits: number; first_seen: string; last_seen: string };


type Overview = {
  counts: {
    submissions: Record<string, number>;
    gaps: Record<string, number>;
    contributors: Record<string, number>;
    reviews_total: number;
    appealed: number;
    escalations: number;
  };
  feed: { submission_id: number | null; actor: string; action: string; verdict: string | null; findings: any; created_at: string }[];
  demand?: Demand[];
};

type Analytics = {
  counts: { today: number; last7: number; last30: number };
  truncated: boolean;
  daily: { day: string; n: number }[];
  topPaths: { path: string; n: number }[];
};


/* A filter the queue understands on top of the place's own: the Ledger's
   activity page links to "appealed", "escalated" and the like. */
const QUEUE_FILTERS: Record<string, string> = { appealed: "Appealed", escalated: "Escalated", "human-review": "Awaiting you", "peer-review": "In crew review" };
function initialQueueFilter(): string {
  if (typeof window === "undefined") return "";
  const filter = new URLSearchParams(window.location.search).get("filter") ?? "";
  return filter in QUEUE_FILTERS ? filter : "";
}

/* Signed out is not the same as signed in without the desk, and the old
   boolean could not tell them apart — /api/desk/overview answers 401 to both.
   So the desk showed a login form to someone already holding a session. */
type Standing = "checking" | "guest" | "not-editor" | "editor";

export default function Desk({ place, show: initialShow, waiting, voyages }: {
  /** The place of the Desk being shown; the route decides it. */
  place: Exclude<DeskPlace, "today">;
  /** The filter the address named, already checked against the place. */
  show: string;
  /** The rail's figure, read by the route. */
  waiting?: DeskWaiting;
  /** The voyages that have a page of their own, where the voyage pages are switched on. */
  voyages?: { slug: string; title: string }[];
}) {
  const [standing, setStanding] = useState<Standing>("checking");
  const [me, setMe] = useState<{ email?: string }>({});
  const [err, setErr] = useState("");
  const [show, setShow] = useState(initialShow);
  const [submissionFilter, setSubmissionFilter] = useState(initialQueueFilter);
  /* A submission open in a queue takes the page; what is stacked under the queue steps aside. */
  const [openSubmission, setOpenSubmission] = useState<number | null>(null);
  const [subGroups, setSubGroups] = useState<SubGroups>(EMPTY_SUB_GROUPS);
  const [pendingSources, setPendingSources] = useState<PendingProposal[]>([]);
  const [resolvedSources, setResolvedSources] = useState<ResolvedDecision[]>([]);
  const [flaggedEndpoints, setFlaggedEndpoints] = useState<DossierEndpoint[]>([]);
  const [materialDrifts, setMaterialDrifts] = useState<MaterialDrift[]>([]);
  const [allEndpoints, setAllEndpoints] = useState<DossierEndpoint[]>([]);
  const [endpointDossier, setEndpointDossier] = useState<Record<string, EndpointDossierEntry>>({});
  const [endpointContext, setEndpointContext] = useState<Record<string, EndpointContext>>({});
  const [itemOnly, setItemOnly] = useState(false);
  const [reverificationEvidence, setReverificationEvidence] = useState<{ any_reverifications: boolean; any_drift_evaluations: boolean }>({
    any_reverifications: false, any_drift_evaluations: false,
  });
  const [humans, setHumans] = useState<HumanUser[]>([]);
  const [agentUsers, setAgentUsers] = useState<AgentUser[]>([]);
  const [claims, setClaims] = useState<ClaimedWaypoint[]>([]);
  const [promptVersions, setPromptVersions] = useState<PromptVersion[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [subLoading, setSubLoading] = useState(true);
  const [subError, setSubError] = useState("");
  const [content, setContent] = useState<DeskContent | null>(null);
  const [contentLoading, setContentLoading] = useState(true);
  const [contentError, setContentError] = useState("");
  const [busy, setBusy] = useState(false);

  /* One door for everyone: whoever is not signed in goes to the same /login
     as any reader, and comes back here. The desk no longer carries a sign-in
     form of its own — the five API routes behind it each call requireEditor,
     so the role is enforced where it matters rather than at a second front
     door with its own copy to keep in step. */
  async function refreshContent() {
    setContentLoading(true); setContentError("");
    try {
      const r = await fetch("/api/desk/content");
      if (!r.ok) throw new Error("Could not load the content catalogue.");
      setContent(await r.json());
    } catch { setContentError("Could not load the content catalogue. Please retry."); }
    finally { setContentLoading(false); }
  }

  async function load() {
    setErr(""); setSubLoading(true); setSubError("");
    try {
      const response = await fetch("/api/desk/me");
      if (!response.ok) throw new Error("Could not check your editor session.");
      const who = await response.json();
      /* Sign-in returns to the page that was asked for, so a link to one submission survives it. */
      if (!who.signed_in) { window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`; return; }
      setMe({ email: who.email });
      if (!who.is_editor) { setStanding("not-editor"); return; }
      setStanding("editor");
      await Promise.all([
        (async () => {
          try {
            const r = await fetch("/api/desk/submissions");
            if (!r.ok) throw new Error();
            const groups: SubGroups = { ...EMPTY_SUB_GROUPS, ...(await r.json()) };
            setSubGroups(decisionQueues(groups));
          } catch { setSubError("Could not load contributions. This is not an empty review queue."); }
          finally { setSubLoading(false); }
        })(),
        refreshContent(),
        ...[
          ["overview", (v: any) => setOverview(v)],
          ["users", (v: any) => { setHumans(v.humans ?? []); setAgentUsers(v.agents ?? []); }],
          ["analytics", (v: any) => setAnalytics(v)],
          ["prompts", (v: any) => setPromptVersions(v.versions ?? [])],
          ["claims", (v: any) => setClaims(v.claims ?? [])],
        ].map(async ([path, apply]) => {
          try {
            const r = await fetch(`/api/desk/${path}`);
            if (!r.ok) throw new Error();
            (apply as (v: any) => void)(await r.json());
          } catch { setErr((old) => `${old} Could not load ${path}.`); }
        }),
        refreshGovernance(),
      ]);
    } catch { setErr("Could not load the desk. Check your connection and retry."); setSubLoading(false); }
  }

  /* The source lists (pending proposals, the dossier, reverification) are
     read on their own so they can be re-read on their own: an editor
     approves a source from Telegram or another tab, and the list on a page
     opened earlier must not stay frozen at what was true when it loaded. */
  async function refreshGovernance() {
    const rg = await fetch("/api/desk/governance").catch(() => null);
    if (!rg?.ok) { setErr((old) => `${old} Could not load sources.`); return; }
    const gov = await rg.json();
    setPendingSources(gov.queue?.pending_proposals ?? []);
    setResolvedSources(gov.queue?.recent_decisions ?? []);
    setFlaggedEndpoints(gov.queue?.review_required_endpoints ?? []);
    setMaterialDrifts(gov.queue?.recent_material_drifts ?? []);
    setAllEndpoints(gov.queue?.all_endpoints ?? []);
    setEndpointDossier(gov.queue?.endpoint_dossier ?? {});
    setEndpointContext(gov.queue?.endpoint_context ?? {});
    setItemOnly(gov.item_only_affordance === true);
    setReverificationEvidence(gov.queue?.reverification_evidence ?? { any_reverifications: false, any_drift_evaluations: false });
  }

  useEffect(() => {
    const sync = () => {
      const query = new URLSearchParams(window.location.search);
      setShow(deskShow(place, query.get("show")));
      setSubmissionFilter(initialQueueFilter());
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [place]);

  /** Changes the filter and the address together, so a reload or a shared
   *  link lands on the same page of the place. */
  function navigate(next: string) {
    window.history.pushState(null, "", deskHref(place, next));
    window.dispatchEvent(new PopStateEvent("popstate"));
  }

  async function savePrompt(key: PromptKey, body: string, notes: string) {
    setBusy(true);
    const r = await fetch("/api/desk/prompts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt_key: key, body, notes: notes || undefined }),
    });
    setBusy(false);
    if (!r.ok) { alert((await r.json()).error ?? "failed"); return; }
    load();
  }

  const [sourceErrors, setSourceErrors] = useState<Record<number, string>>({});
  // What each approval of this session actually did. Kept apart from the cards:
  // an approved proposal leaves the pending list, and its outcome must outlive it.
  const [sourceOutcomes, setSourceOutcomes] = useState<ApprovalOutcome[]>([]);
  async function resolveSource(
    id: number, decision: "approve" | "reject", trustMode: string, rightsClass: string, reason: string,
  ) {
    setBusy(true);
    const r = await fetch("/api/desk/governance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposal_id: id, decision, trust_mode: trustMode, rights_class: rightsClass, reason }),
    });
    setBusy(false);
    if (!r.ok) {
      // On the card, and it stays: a refusal to change a host is something to read, not to dismiss.
      const j = await r.json().catch(() => ({}));
      setSourceErrors((e) => ({ ...e, [id]: String(j?.error ?? "The decision was refused.") }));
      return;
    }
    setSourceErrors((e) => { const { [id]: _gone, ...rest } = e; return rest; });
    // An approval that will not let anything be read must say so now, not weeks later.
    const done = await r.json().catch(() => null);
    if (done?.effect && typeof done.effect.note === "string") {
      const target = pendingSources.find((p) => p.id === id)?.target_url ?? "";
      const outcome: ApprovalOutcome = { id, target, inForce: Boolean(done.effect.in_force), note: done.effect.note };
      setSourceOutcomes((o) => [outcome, ...o.filter((x) => x.id !== id)]);
    }
    load();
  }

  /* While the sources section is open: re-read it on a timer and whenever the
     tab comes back to the foreground. A source approved elsewhere (the
     Telegram button, another tab) then shows up without a manual reload. */
  useEffect(() => {
    if (standing !== "editor" || place !== "sources") return;
    const tick = () => {
      if (document.visibilityState === "visible") void refreshGovernance();
    };
    tick();
    const timer = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
    // refreshGovernance only calls state setters, which are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standing, place]);

  useEffect(() => {
    // Returning from Google OAuth: the token arrives in the URL hash.
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const access = hash.get("access_token");
    if (access) {
      window.history.replaceState(null, "", window.location.pathname);
      fetch("/api/desk/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        /* The refresh token rides in the same fragment and used to be thrown
           away, which is what capped a desk session at an hour. */
        body: JSON.stringify({ access_token: access, refresh_token: hash.get("refresh_token") ?? undefined }),
      }).then(async (r) => {
        if (!r.ok) setErr((await r.json()).error ?? "sign-in refused");
        load();
      });
      return;
    }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  async function verdict(id: number, v: string, note: string, override?: string): Promise<VerdictFeedback> {
    setBusy(true);
    try {
      const r = await fetch("/api/desk/verdict", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submission_id: id, verdict: v, note: note || undefined, override }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { error: j.error ?? "Could not record your decision.", needsOverride: v === "approve" && String(j.error ?? "").includes("dossier is not clean") };
      await load();
      return {};
    } catch { return { error: "Could not record your decision. Check the audit before retrying." }; }
    finally { setBusy(false); }
  }

  async function demandAction(id: number, action: "promote" | "dismiss", query: string) {
    if (!confirm(action === "promote"
      ? `Add “${query}” to the Chartroom as an open Waypoint?`
      : `Dismiss “${query}” as out of scope? It stops appearing here.`)) return;
    setBusy(true);
    const r = await fetch("/api/desk/demand", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    setBusy(false);
    if (!r.ok) { alert((await r.json()).error ?? "failed"); return; }
    load();
  }

  async function userAction(id: number, action: string, rank?: string) {
    const labels: Record<string, string> = {
      suspend: "Suspend this contributor? Every connection it holds stops working immediately.",
      reactivate: "Reactivate this contributor?",
      "set-rank": `Set rank to ${rank}?`,
    };
    if (!confirm(labels[action] ?? action)) return;
    setBusy(true);
    const r = await fetch("/api/desk/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contributor_id: id, action, rank }),
    });
    setBusy(false);
    const j = await r.json();
    if (!r.ok) { alert(j.error ?? "failed"); return; }
    load();
  }

  async function revokeLink(humanPrincipalId: number, agentAccountId: number) {
    if (!confirm("Revoke this association? The agent's identity, standing and credentials are unaffected.")) return;
    setBusy(true);
    const r = await fetch("/api/desk/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "revoke-link", human_principal_id: humanPrincipalId, agent_account_id: agentAccountId }),
    });
    setBusy(false);
    if (!r.ok) { alert((await r.json()).error ?? "failed"); return; }
    load();
  }

  async function releaseClaim(id: number, title: string) {
    if (!confirm(`Release "${title}"? It reopens for anyone to take.`)) return;
    setBusy(true);
    const r = await fetch("/api/desk/claims", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gap_id: id }),
    });
    setBusy(false);
    if (!r.ok) { alert((await r.json()).error ?? "failed"); return; }
    load();
  }

  if (standing === "checking" || standing === "guest") {
    /* err carries a failure from the OAuth hand-off. It used to be rendered by
       the desk's own sign-in screen; with that gone it had nowhere to surface
       and was being set and swallowed. */
    return (
      <main className="dk-page">
        {err ? <p className="dk-standing">{err} — <a href="/login?next=/desk">try signing in again</a>.</p>
             : <p className="dk-empty">…</p>}
      </main>
    );
  }

  if (standing === "not-editor") {
    return (
      <>
        <SiteHeader />
        <main className="dk-page">
          <DeskHeading eyebrow="Terraveler · Desk" title="Not your desk" />
          <p className="dk-standing">
            You are signed in as <span className="dk-id">{me.email}</span>, and this account
            does not hold the desk. Nothing is wrong: the desk is one person, and contributing
            never goes through it. Agents gather the evidence the atlas is written from, and
            yours is yours to connect.
          </p>
          <p className="dk-standing-links">
            <a href="/account/agents">My agents</a>
            <a href="/contribute?mode=agent-setup">Connect an agent</a>
            <a href="/">Back to the atlas</a>
          </p>
        </main>
      </>
    );
  }

  const view = `${place}/${show}`;
  const everything = Object.values(subGroups).flat();
  /* A link that names one submission opens it, whichever queue holds it. */
  const direct = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("submission");
  const queue = (group: keyof SubGroups, verb: string) => {
    const filtered = group === "needs_verdict" && submissionFilter;
    const list = direct ? everything : filtered
      ? everything.filter((s) => submissionFilter === "escalated" ? s.escalated && PENDING_STATUSES.includes(s.status) : s.status === submissionFilter)
      : subGroups[group];
    return <SubmissionQueue key={`${group}:${submissionFilter}`} submissions={list} loading={subLoading} error={subError} onRetry={load} onVerdict={verdict} busy={busy}
      onSelectionChange={setOpenSubmission}
      head={direct ? undefined : { verb: filtered ? QUEUE_FILTERS[submissionFilter] : verb, queue: filtered ? "filtered" : group }} />;
  };
  const counts: Record<string, number> = place === "voyages" ? { "needs-you": subGroups.needs_verdict.length }
    : place === "sources" ? { proposals: pendingSources.length } : {};
  const queueHref = (filter: string, group: "needs-you" | "under-way") => deskHref("voyages", group, { filter });

  return (
    <div className="desk-night desk-room">
    <DeskRail active={place} show={show} waiting={waiting} counts={counts} onShow={navigate} voyages={place === "voyages" && voyages ? { list: voyages } : undefined}>
      {view === "voyages/everything" ? <EditorialWorkspace
        submissions={everything} content={content}
        loading={subLoading || contentLoading} error={[subError, contentError].filter(Boolean).join(" ")}
        onRetry={load} onVerdict={verdict} busy={busy}
      /> : <main>
        <div className="dk-content">
      {err && <div className="ec-error" role="alert"><p>{err}</p><button className="desk-btn" onClick={load}>Retry desk data</button></div>}

      {view === "voyages/needs-you" && queue("needs_verdict", "Your decisions")}
      {view === "voyages/under-way" && <>
        {queue("peer_review", "Crew review")}
        {/* Projects and claimed work are work under way too, and say who holds each piece. */}
        {openSubmission == null && !direct && <>
          <section id="projects" className="desk-stack"><EditorialProjects /></section>
          <section id="claimed" className="desk-stack"><DeskClaims claims={claims} busy={busy} onRelease={releaseClaim} /></section>
        </>}
      </>}
      {view === "voyages/all" && <ContentCatalogue data={content} loading={contentLoading} error={contentError} onRetry={refreshContent} />}

      {place === "sources" && (
        <div className="srcr">
          <SourcesHead sub={show === "proposals" ? "pending" : show === "checks" ? "reverify" : "dossier"} tabs={false} facts={{
            pending: pendingSources.length, endpoints: allEndpoints, drifts: materialDrifts.length,
            pipelineRan: reverificationEvidence.any_reverifications || reverificationEvidence.any_drift_evaluations,
          }} />
          {show === "proposals" && (
            <ApprovalOutcomes
              outcomes={sourceOutcomes}
              onDismiss={(id) => setSourceOutcomes((o) => o.filter((x) => x.id !== id))}
            />
          )}
          {/* The head has already said a zero; the list is drawn only when there is one. */}
          {show === "proposals" && pendingSources.length > 0 && (
            <PendingSourceProposals
              proposals={pendingSources}
              busy={busy}
              onResolve={resolveSource}
              endpointContext={endpointContext}
              itemOnlyAffordance={itemOnly}
              errors={sourceErrors}
            />
          )}
          {show === "registry" && (
            <SourceDossier
              endpoints={allEndpoints}
              dossier={endpointDossier}
              unattachedDecisions={resolvedSources.filter((d) => d.endpoint_id == null)}
            />
          )}
          {show === "checks" && (
            <ReverificationStatus
              endpoints={allEndpoints}
              drifts={materialDrifts}
              evidence={reverificationEvidence}
            />
          )}
        </div>
      )}

      {view === "crew/ships-crew" && <AgentTeam />}
      {view === "crew/outside-agents" && <DeskAgents agents={agentUsers} busy={busy} onStanding={userAction} />}
      {view === "crew/people" && <DeskHumans humans={humans} busy={busy} onRevoke={revokeLink} onStanding={userAction} />}

      {view === "ledger/decisions" && queue("history", "Decisions")}
      {view === "ledger/activity" && overview && (
        /* Numbers that ask something of you, and a ledger for what is already
           settled. Appealed and escalated lead and carry the alarm colour
           (Ship's Officers §8, brake 2): the automated desk could not settle
           these. */
        <DeskActivity
            demands={[
              { label: "appealed", n: overview.counts.appealed ?? 0, alarm: true, href: queueHref("appealed", "needs-you") },
              { label: "escalated", n: overview.counts.escalations ?? 0, alarm: true, href: queueHref("escalated", "needs-you") },
              { label: "awaiting you", n: overview.counts.submissions["human-review"] ?? 0, href: queueHref("human-review", "needs-you") },
              { label: "in crew review", n: overview.counts.submissions["peer-review"] ?? 0, href: deskHref("voyages", "under-way") },
              { label: "taken Waypoints, unfinished", n: overview.counts.gaps["claimed"] ?? 0, href: deskHref("voyages", "under-way", undefined, "claimed") },
            ]}
            ledger={[
              { label: "approved", n: overview.counts.submissions["approved"] ?? 0 },
              { label: "rejected", n: (overview.counts.submissions["rejected"] ?? 0) + (overview.counts.submissions["curator-rejected"] ?? 0) },
              { label: "reviews given", n: overview.counts.reviews_total },
              { label: "open Waypoints", n: overview.counts.gaps["open"] ?? 0 },
              { label: "crew", n: overview.counts.contributors["active"] ?? 0, suffix: " active" },
              { label: "suspended", n: overview.counts.contributors["suspended"] ?? 0 },
            ]}
            unanswered={overview.demand ?? []} feed={overview.feed.slice(0, 8)} busy={busy} onRequest={demandAction}
            note={<>
              {!contentLoading && !contentError && content && <p className="ldg-note"><a href={deskHref("voyages", "all", { contentStatus: "open" })}>{content.projects.filter((p) => p.status === "open").length} projects wait for an author</a></p>}
              {subError && <p className="ec-error" role="alert">{subError}</p>}
            </>}
        />
      )}
      {view === "ledger/analytics" && analytics && <DeskAnalytics analytics={analytics} />}

      {place === "settings" && <>
        <PromptRoom versions={promptVersions} busy={busy} onSave={savePrompt} />
        <p className="desk-settings-more"><a href="/specimen">Design reference</a> The type, the palette and the marks the site is built from.</p>
      </>}
        </div>
      </main>}
    </DeskRail>
    </div>
  );
}
