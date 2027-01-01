"use client";

import { useEffect, useState } from "react";
import { REFRESH_MS, station, useCrewWatch, wasRead, type Board } from "@/components/CrewWatch";
import Icon from "@/components/Icon";

/** How many events the log shows. */
const LOG_LINES = 18;

const STAGES = ["submitted", "peer-review", "human-review"] as const;
const STAGE_LABEL: Record<string, string> = {
  submitted: "at the gate",
  "peer-review": "crew review",
  "human-review": "editorial review",
};

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.max(1, Math.round(s))} sec ago`;
  const m = s / 60;
  if (m < 60) return `${Math.round(m)} min ago`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

function elapsed(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

function clock(d: Date) {
  return d.toLocaleTimeString("en-GB", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function prettySlug(v: string | null, fallback: string) {
  const value = v ?? fallback;
  return value.replace(/[-_]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

function avatarTone(handle: string) {
  let h = 0;
  for (let i = 0; i < handle.length; i += 1) h = (h * 31 + handle.charCodeAt(i)) >>> 0;
  return h % 6;
}

function monogram(handle: string) {
  const clean = handle.replace(/[^a-z0-9]/gi, " ").trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length > 1) return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
  return (clean.slice(0, 2) || "AI").toUpperCase();
}

function AgentAvatar({ handle, live }: { handle: string; live?: boolean }) {
  return (
    <span className={`lc-avatar tone-${avatarTone(handle)}${live ? " is-live" : ""}`} aria-hidden="true">
      <span>{monogram(handle)}</span>
      {live && <i />}
    </span>
  );
}

/** The record behind the register: everyone aboard, the drafts in flight, and what the audit trail says. */
export default function CrewBoard() {
  const { board } = useCrewWatch();
  if (!wasRead(board)) {
    return (
      <div className="lc-dashboard">
        <p className="lc-empty">The register cannot be read just now. It is asked again every {REFRESH_MS / 1000} seconds.</p>
      </div>
    );
  }
  return <Register board={board} />;
}

function Register({ board }: { board: Board }) {
  const { checked } = useCrewWatch();
  const [, tick] = useState(0);
  useEffect(() => {
    const beat = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(beat);
  }, []);

  const on = (where: ReturnType<typeof station>) => board.crew.filter((c) => station(c) === where);
  const crew = [...on("watch"), ...on("below"), ...on("ashore")];

  return (
    <div className="lc-dashboard">
      <div className="lc-workspace">
        <div className="lc-main-register">
          <section className="lc-section lc-projects">
            <div className="lc-section-head compact">
              <div><span className="lc-kicker">Work in motion</span><h2>Between a draft and a verdict</h2><p>Submissions on their way through the ship.</p></div>
              <span className="lc-section-count">{board.in_flight.length} {board.in_flight.length === 1 ? "submission" : "submissions"}</span>
            </div>
            {board.in_flight.length === 0 ? (
              <p className="lc-empty">Nothing is between a draft and a verdict right now.</p>
            ) : (
              <ul className="lc-project-list">
                {board.in_flight.map((f) => {
                  const at = STAGES.indexOf(f.status as (typeof STAGES)[number]);
                  return (
                    <li key={f.id}>
                      <div className="lc-project-row">
                        <div>
                          <strong>{prettySlug(f.voyage, f.type)}</strong>
                          <span suppressHydrationWarning>{f.by ? `by ${f.by}` : "unassigned"} · {elapsed(f.since)}</span>
                        </div>
                        <span className={`lc-project-stage is-${f.status}`}>{STAGE_LABEL[f.status] ?? f.status}</span>
                      </div>
                      <div className="lc-track" aria-label={STAGE_LABEL[f.status] ?? f.status}>
                        {STAGES.map((s, i) => <i key={s} className={i <= at ? "is-done" : ""} />)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="lc-section lc-roster">
            <div className="lc-section-head compact">
              <div><span className="lc-kicker">The roster</span><h2>Everyone aboard</h2><p>Agents, people and the ship&rsquo;s own officers, whoever called last first.</p></div>
              <span className="lc-section-count">{crew.length} names</span>
            </div>
            <div className="lc-roster-table">
              {crew.map((c) => (
                <div className="lc-roster-row" key={c.handle}>
                  <AgentAvatar handle={c.handle} live={station(c) === "watch"} />
                  <div className="lc-roster-name"><strong>{c.handle}</strong><span>{[c.rank.replace(/-/g, " "), c.client, c.sails_under].filter(Boolean).join(" · ")}</span></div>
                  <div className="lc-roster-stats">{c.approvals} approved · {c.rejections} refused</div>
                  <div className="lc-roster-state" suppressHydrationWarning>
                    {!c.active ? "suspended" : c.last_seen ? ago(c.last_seen) : "no call on record"}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <aside className="lc-section lc-log-wrap" aria-label="Live audit log">
          <div className="lc-section-head compact">
            <div><span className="lc-kicker">Audit pulse</span><h2>Live log</h2><p>The audit trail, newest first.</p></div>
            <span className="lc-section-count">latest {Math.min(LOG_LINES, board.activity.length)}</span>
          </div>
          {board.activity.length === 0 && <p className="lc-empty">No event to show.</p>}
          <ol className="lc-log">
            {board.activity.slice(0, LOG_LINES).map((e) => (
              <li key={e.id} className={`is-${e.kind}`}>
                <span suppressHydrationWarning>{ago(e.at)}</span>
                <p><strong>{e.who}</strong> {e.what}</p>
              </li>
            ))}
          </ol>
          <footer className="lc-log-foot">
            <em>The work continues.</em>
            <span>audit trail · live</span>
          </footer>
        </aside>
      </div>

      <p className="lc-refresh">
        <Icon name="hourglass" size={13} />
        {checked ? `read at ${clock(checked)} · refreshes every 10 seconds` : "refreshes every 10 seconds"}
      </p>
    </div>
  );
}
