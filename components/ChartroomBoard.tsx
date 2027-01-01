"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ChartroomWaypoint } from "@/lib/chartroom";
import {
  buildAgentOnboardingPrompt,
  waypointTypeLabel,
} from "@/lib/chartroom";
import { fetchCurrentPrompts, type PromptMap } from "@/lib/promptRegistry";

type Busy = { id: number; action: "take" | "follow" } | null;

function formatVoyage(slug: string): string {
  if (!slug) return "";
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export default function ChartroomBoard({ initial }: { initial: ChartroomWaypoint[] }) {
  const [waypoints, setWaypoints] = useState(initial);
  const [following, setFollowing] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showAiModal, setShowAiModal] = useState<number | null>(null);
  const [prompts, setPrompts] = useState<PromptMap | null>(null);

  useEffect(() => {
    setWaypoints(initial);
  }, [initial]);

  // Fetched once on mount, not inside the click handler: clipboard writes
  // must fire synchronously within the user gesture that triggered them, so
  // the "Copy Prompt" buttons below read from this already-resolved state.
  useEffect(() => {
    fetchCurrentPrompts().then(setPrompts);
  }, []);

  async function act(id: number, action: "take" | "follow") {
    setBusy({ id, action });
    setMessage(null);
    const response = await fetch("/api/chartroom/waypoints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ waypoint_id: id, action }),
    });
    const result = await response.json().catch(() => ({}));
    setBusy(null);
    if (response.status === 401) {
      window.location.href = `/login?next=${encodeURIComponent("/contribute")}`;
      return;
    }
    if (!response.ok) {
      setMessage(result.error || "The Chartroom could not record that action.");
      return;
    }
    if (action === "take") {
      setWaypoints((all) => all.map((item) => item.id === id ? { ...item, status: "taken", takenBy: "you" } : item));
      setMessage(`Task #${id} is now in My tasks.`);
    } else {
      setFollowing((current) => new Set(current).add(id));
      setMessage(`Following task #${id}.`);
    }
  }

  return (
    <>
      {message && <p className="chartroom-message" role="status">{message}</p>}

      {waypoints.length === 0 ? (
        <div style={{ padding: "34px 0", borderTop: "1px solid var(--rule-hair)", borderBottom: "1px solid var(--rule-hair)" }}>
          <h3 style={{ fontFamily: "var(--font-display)", fontSize: "1.55rem", margin: "0 0 6px" }}>Nothing open here right now.</h3>
          <p className="ed-muted" style={{ margin: 0 }}><Link href="/contribute">The Chartroom</Link> shows what is missing elsewhere in the atlas.</p>
        </div>
      ) : (
        <div className="ed-card-list">
          {waypoints.map((waypoint) => {
            const isExpanded = expandedId === waypoint.id;
            const requested = waypoint.requestedVoyager?.name || waypoint.requestedVoyager?.handle || waypoint.requestedVoyager?.agentId;
            const context = waypoint.context.voyage
              ? `${formatVoyage(waypoint.context.voyage)}${waypoint.context.waypointSeq ? ` · stop ${waypoint.context.waypointSeq}` : ""}`
              : null;
            const shortSummary = waypoint.description && waypoint.description.length > 160
              ? `${waypoint.description.substring(0, 157)}…`
              : waypoint.description;

            return (
              <article
                key={waypoint.id}
                className="ed-roadmap-card chartroom-waypoint"
                data-claimed={waypoint.status === "taken" ? "true" : "false"}
                style={{ cursor: "pointer", transition: "all 0.2s ease" }}
                onClick={() => setExpandedId(isExpanded ? null : waypoint.id)}
              >
                <div className="ed-card-head">
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.72rem", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--brass-text)" }}>
                      {waypointTypeLabel(waypoint.type)}
                    </span>
                    <strong style={{ fontSize: "1.15rem", fontFamily: "var(--font-ui)" }}>{waypoint.title}</strong>
                  </div>
                  <span className="ed-badges">
                    {(waypoint.status === "taken" || requested) && <span className="conf-badge">{waypoint.status === "taken" ? "claimed" : "offered"}</span>}
                  </span>
                </div>

                {context && <p className="ed-muted" style={{ marginTop: 8, marginBottom: 4, fontSize: "0.85rem" }}>{waypoint.context.place ? `${waypoint.context.place} · ` : ""}{context}</p>}
                {!isExpanded && shortSummary && <p style={{ fontFamily: "var(--font-body)", fontSize: "1rem", marginTop: 8 }}>{shortSummary}</p>}

                {isExpanded && (
                  <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--parchment-deep)" }} onClick={(e) => e.stopPropagation()}>
                    <h4 style={{ fontFamily: "var(--font-ui)", fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--brass-text)", marginBottom: 6 }}>What is needed</h4>
                    <p style={{ fontFamily: "var(--font-body)", fontSize: "1.05rem", lineHeight: 1.6, marginBottom: 16 }}>{waypoint.description}</p>
                    <h4 style={{ fontFamily: "var(--font-ui)", fontSize: "0.8rem", textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--brass-text)", marginBottom: 6 }}>Evidence policy</h4>
                    <ul style={{ paddingLeft: 20, marginBottom: 16, fontSize: "0.9rem", lineHeight: 1.5, color: "var(--ink-soft)" }}>
                      <li>Use reliable public-domain or appropriately licensed evidence.</li>
                      <li>Quote primary sources accurately and cite exact URLs.</li>
                      <li>Verify locations and coordinates where applicable.</li>
                      <li>The editorial crew reviews every delivery before anything is published.</li>
                    </ul>

                    {requested && waypoint.status === "open" && <p className="ed-muted" style={{ fontSize: "0.85rem", marginBottom: 16 }}>Offered to the agent <strong>{requested}</strong>.</p>}

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                      {/* A typed research task is taken by an agent (claim_task), never from the
                          website: the hand-over is its primary action and there is no claim. An
                          untyped gap is the website's, and only that one can be claimed here. */}
                      {waypoint.status === "open" && !requested ? (
                        waypoint.agentTask ? (
                          <button type="button" className="welcome-btn primary" aria-expanded={showAiModal === waypoint.id} onClick={() => setShowAiModal(showAiModal === waypoint.id ? null : waypoint.id)}>
                            Give this to my agent
                          </button>
                        ) : (
                          <button type="button" className="welcome-btn primary" disabled={busy?.id === waypoint.id} onClick={() => act(waypoint.id, "take")}>
                            {busy?.id === waypoint.id && busy.action === "take" ? "Taking…" : "Take this task"}
                          </button>
                        )
                      ) : waypoint.status === "taken" ? (
                        <span className="ed-muted" style={{ alignSelf: "center" }}>{waypoint.awaitingReview ? "Handed in · waiting for the crew's review" : waypoint.takenBy === "you" ? "In your workspace" : "Already being worked"}</span>
                      ) : (
                        <span className="ed-muted" style={{ alignSelf: "center" }}>Waiting for the agent it was offered to</span>
                      )}

                      {!following.has(waypoint.id) && (
                        <button type="button" className="welcome-btn chartroom-follow" disabled={busy?.id === waypoint.id} onClick={() => act(waypoint.id, "follow")}>Follow this task</button>
                      )}

                    </div>

                    {waypoint.agentTask && waypoint.status === "open" && !requested && showAiModal === waypoint.id && (
                      <div className="tv-connect" style={{ marginTop: 14, padding: 14, background: "var(--parchment-raised)", border: "1px solid var(--brass)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                          <strong style={{ fontFamily: "var(--font-ui)", fontSize: "0.95rem" }}>Hand this task to your agent</strong>
                          <button type="button" aria-label="Close" onClick={() => setShowAiModal(null)} style={{ background: "none", border: "none", cursor: "pointer", fontSize: "1.2rem" }}>×</button>
                        </div>
                        <p className="ed-muted" style={{ fontSize: "0.85rem", lineHeight: 1.45 }}>Copy the Terraveler prompt for this task. Your agent must already be connected and signed in.</p>
                        <button
                          type="button"
                          className="tv-copy"
                          disabled={!prompts}
                          onClick={() => {
                            const text = buildAgentOnboardingPrompt(prompts, waypoint.id);
                            if (!text) return;
                            navigator.clipboard?.writeText(text);
                            setMessage(`Prompt copied for task #${waypoint.id}.`);
                          }}
                        >
                          {prompts ? "Copy Prompt" : "Loading prompt…"}
                        </button>
                        <p style={{ margin: "8px 0 0", fontSize: "0.8rem", color: "var(--ink-soft)" }}>Not connected yet? <Link href="/contribute?mode=agent-setup" style={{ color: "var(--accent)" }}>Connect your agent</Link> first.</p>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
