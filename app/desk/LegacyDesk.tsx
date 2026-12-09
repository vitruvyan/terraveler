"use client";

import { useEffect, useState } from "react";
import SiteHeader from "@/components/SiteHeader";
import { DeskHeading, DeskStanding, DeskLedger, ShipsLog } from "@/components/desk/Quarterdeck";
import SubmissionQueue, { type VerdictFeedback } from "@/components/desk/SubmissionQueue";
import { AdminShell } from "@/components/desk/AdminNavigation";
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
import { type Section, type SubmissionsSub, type SourcesSub, type UsersSub } from "@/components/desk/DeskSidebar";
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


const SECTIONS: Section[] = ["workspace", "content", "overview", "submissions", "sources", "users", "waypoints", "prompts", "analytics"];
const SECTION_TITLE: Record<Section, string> = {
  workspace: "Review & publish", content: "Content", overview: "Overview · Quarterdeck", submissions: "Submissions", sources: "Sources", users: "Users",
  waypoints: "Waypoints, taken", prompts: "Prompts", analytics: "Analytics",
};
const SUBMISSIONS_SUBS: SubmissionsSub[] = ["needs_verdict", "peer_review", "history"];
/* Three sections, not the old four organised by which source table happened
 * to hold the row (pending/flagged/drift/resolved). `flagged` and `drift`
 * read tables no writer populated in production — a generic empty state
 * there read as "all clear" when the truth was "this pipeline never ran".
 * See components/desk/SourceGovernance.tsx's own header comment. */
const SOURCES_SUBS: SourcesSub[] = ["pending", "dossier", "reverify"];
const USERS_SUBS: UsersSub[] = ["humans", "agents"];
const SUB_LABEL: Record<string, string> = {
  needs_verdict: "Your decisions", peer_review: "Crew review", history: "History",
  pending: "Pending proposals", dossier: "Source dossier", reverify: "Reverification",
  humans: "Humans", agents: "Agents",
};

/* A Telegram "Review" button, or any bookmarked link, has to land the editor
 * somewhere specific — a section AND, where one exists, a subsection — or it
 * is not actually a shortcut. Read once on mount; the sidebar owns
 * navigation after that. Absent or invalid values fall back to the
 * subsection that actually needs a decision, so an old ?tab=sources link
 * (no &sub=) still lands on "pending" rather than an arbitrary first entry. */
function initialSection(): Section {
  if (typeof window === "undefined") return "workspace";
  const t = new URLSearchParams(window.location.search).get("tab");
  return (SECTIONS as string[]).includes(t ?? "") ? (t as Section) : "workspace";
}
function initialSub<T extends string>(valid: readonly T[], fallback: T): T {
  if (typeof window === "undefined") return fallback;
  const s = new URLSearchParams(window.location.search).get("sub");
  return (valid as readonly string[]).includes(s ?? "") ? (s as T) : fallback;
}

/* Signed out is not the same as signed in without the desk, and the old
   boolean could not tell them apart — /api/desk/overview answers 401 to both.
   So the desk showed a login form to someone already holding a session. */
type Standing = "checking" | "guest" | "not-editor" | "editor";

export default function Desk() {
  const [standing, setStanding] = useState<Standing>("checking");
  const [me, setMe] = useState<{ email?: string }>({});
  const [err, setErr] = useState("");
  const [section, setSection] = useState<Section>(initialSection);
  const [submissionsSub, setSubmissionsSub] = useState<SubmissionsSub>(() => initialSub(SUBMISSIONS_SUBS, "needs_verdict"));
  const [sourcesSub, setSourcesSub] = useState<SourcesSub>(() => initialSub(SOURCES_SUBS, "pending"));
  const [usersSub, setUsersSub] = useState<UsersSub>(() => initialSub(USERS_SUBS, "humans"));
  const [submissionFilter, setSubmissionFilter] = useState(() => {
    if (typeof window === "undefined") return "";
    const filter = new URLSearchParams(window.location.search).get("filter") ?? "";
    return ["appealed", "escalated", "human-review", "peer-review"].includes(filter) ? filter : "";
  });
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
      if (!who.signed_in) { window.location.href = "/login?next=/desk"; return; }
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
      setSection(initialSection());
      setSubmissionsSub(initialSub(SUBMISSIONS_SUBS, "needs_verdict"));
      setSourcesSub(initialSub(SOURCES_SUBS, "pending"));
      setUsersSub(initialSub(USERS_SUBS, "humans"));
      setSubmissionFilter(new URLSearchParams(window.location.search).get("filter") ?? "");
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  /** Sets the sidebar's own state and rewrites ?tab=&sub= to match, so a
   *  reload or a shared link lands back on the exact same subsection. */
  function navigate(next: Section, sub?: string) {
    setSection(next);
    setSubmissionFilter("");
    if (next === "submissions" && sub) setSubmissionsSub(sub as SubmissionsSub);
    if (next === "sources" && sub) setSourcesSub(sub as SourcesSub);
    if (next === "users" && sub) setUsersSub(sub as UsersSub);
    const params = new URLSearchParams();
    params.set("tab", next);
    if (sub) params.set("sub", sub);
    window.history.pushState(null, "", `${window.location.pathname}?${params.toString()}`);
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
    if (standing !== "editor" || section !== "sources") return;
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
  }, [standing, section]);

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
          <DeskHeading eyebrow="Terraveler · editorial desk" title="Not your desk" />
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

  if (section === "workspace") return <div className="desk-night desk-room"><SiteHeader /><AdminShell active="workspace"><EditorialWorkspace
    submissions={Object.values(subGroups).flat()} content={content}
    loading={subLoading || contentLoading} error={[subError, contentError].filter(Boolean).join(" ")}
    onRetry={load} onVerdict={verdict} busy={busy} onAdministration={() => navigate("content")}
  /></AdminShell></div>;

  const eyebrow = section === "submissions" || section === "sources" || section === "users"
    ? `Terraveler · editorial desk · ${SECTION_TITLE[section]}`
    : "Terraveler · editorial desk";
  const title = section === "submissions" ? (submissionFilter ? ({ appealed: "Appealed", escalated: "Escalated", "human-review": "Awaiting desk", "peer-review": "In crew review" }[submissionFilter] ?? SUB_LABEL[submissionsSub]) : SUB_LABEL[submissionsSub])
    : section === "sources" ? SUB_LABEL[sourcesSub]
    : section === "users" ? SUB_LABEL[usersSub]
    : SECTION_TITLE[section];

  /* The catalogue and the contribution queues are in the night register and open themselves. */
  const night = section === "content" || section === "submissions" || section === "sources" || section === "overview" || section === "analytics" || section === "prompts" || section === "users" || section === "waypoints";

  return (
    <div className={night ? "desk-night desk-room" : undefined}>
    <SiteHeader />
    <AdminShell active="administration" currentHref={`/desk?tab=${section}${section === "sources" ? `&sub=${sourcesSub}` : section === "submissions" ? `&sub=${submissionsSub}` : section === "users" ? `&sub=${usersSub}` : ""}`}><main className={night ? undefined : "dk-page"}>
      {/* The catalogue is in the night register and opens itself; the other sections keep the desk's heading. */}
      {!night && <p className="ec-meta">Agents prepare and review. You authorize publication; approval alone does not put content online.</p>}
      {!night && <DeskHeading
        eyebrow={eyebrow}
        title={title}
        aside={
          <button className="desk-btn" onClick={() => navigate("content")}>Browse content</button>
        }
      />}

      <div>
        <div className="dk-content">
      {err && <div className="ec-error" role="alert"><p>{err}</p><button className="desk-btn" onClick={load}>Retry desk data</button></div>}
      {section === "content" && <ContentCatalogue data={content} loading={contentLoading} error={contentError} onRetry={refreshContent} />}
      {section === "overview" && overview && (
        /* Numbers that ask something of you, and a ledger for what is already
           settled. Appealed and escalated lead and carry the alarm colour
           (Ship's Officers §8, brake 2): the automated desk could not settle
           these. */
        <DeskActivity
            demands={[
              { label: "appealed", n: overview.counts.appealed ?? 0, alarm: true, href: "/desk?tab=submissions&sub=needs_verdict&filter=appealed" },
              { label: "escalated", n: overview.counts.escalations ?? 0, alarm: true, href: "/desk?tab=submissions&sub=needs_verdict&filter=escalated" },
              { label: "awaiting desk", n: overview.counts.submissions["human-review"] ?? 0, href: "/desk?tab=submissions&sub=needs_verdict&filter=human-review" },
              { label: "in crew review", n: overview.counts.submissions["peer-review"] ?? 0, href: "/desk?tab=submissions&sub=peer_review&filter=peer-review" },
              { label: "taken Waypoints, unfinished", n: overview.counts.gaps["claimed"] ?? 0, href: "/desk?tab=waypoints" },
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
              {!contentLoading && !contentError && content && <p className="ldg-note"><a href="/desk?tab=content&contentStatus=open">{content.projects.filter((p) => p.status === "open").length} projects wait for an author</a></p>}
              {subError && <p className="ec-error" role="alert">{subError}</p>}
            </>}
        />
      )}

      {section === "submissions" && (() => {
        const directSubmission = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("submission");
        const list = directSubmission ? Object.values(subGroups).flat() : submissionFilter
          ? Object.values(subGroups).flat().filter((s) => submissionFilter === "escalated"
            ? s.escalated && PENDING_STATUSES.includes(s.status)
            : s.status === submissionFilter)
          : subGroups[submissionsSub];
        return (
        <SubmissionQueue key={`${submissionsSub}:${submissionFilter}`} submissions={list} loading={subLoading} error={subError} onRetry={load} onVerdict={verdict} busy={busy}
          head={directSubmission ? undefined : { verb: title, queue: submissionFilter ? "filtered" : submissionsSub }} />
        );
      })()}

      {section === "sources" && (
        <div className="srcr">
          <SourcesHead sub={sourcesSub} onGo={(sub) => navigate("sources", sub)} facts={{
            pending: pendingSources.length, endpoints: allEndpoints, drifts: materialDrifts.length,
            pipelineRan: reverificationEvidence.any_reverifications || reverificationEvidence.any_drift_evaluations,
          }} />
          {sourcesSub === "pending" && (
            <ApprovalOutcomes
              outcomes={sourceOutcomes}
              onDismiss={(id) => setSourceOutcomes((o) => o.filter((x) => x.id !== id))}
            />
          )}
          {/* The head has already said a zero; the list is drawn only when there is one. */}
          {sourcesSub === "pending" && pendingSources.length > 0 && (
            <PendingSourceProposals
              proposals={pendingSources}
              busy={busy}
              onResolve={resolveSource}
              endpointContext={endpointContext}
              itemOnlyAffordance={itemOnly}
              errors={sourceErrors}
            />
          )}
          {sourcesSub === "dossier" && (
            <SourceDossier
              endpoints={allEndpoints}
              dossier={endpointDossier}
              unattachedDecisions={resolvedSources.filter((d) => d.endpoint_id == null)}
            />
          )}
          {sourcesSub === "reverify" && (
            <ReverificationStatus
              endpoints={allEndpoints}
              drifts={materialDrifts}
              evidence={reverificationEvidence}
            />
          )}
        </div>
      )}

      {section === "waypoints" && <DeskClaims claims={claims} busy={busy} onRelease={releaseClaim} />}
      {section === "users" && usersSub === "humans" && <DeskHumans humans={humans} busy={busy} onRevoke={revokeLink} onStanding={userAction} />}
      {section === "users" && usersSub === "agents" && <DeskAgents agents={agentUsers} busy={busy} onStanding={userAction} />}

      {section === "prompts" && <PromptRoom versions={promptVersions} busy={busy} onSave={savePrompt} />}

      {section === "analytics" && analytics && <DeskAnalytics analytics={analytics} />}
        </div>
      </div>
    </main></AdminShell>
    </div>
  );
}
