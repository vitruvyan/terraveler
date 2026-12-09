import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import { DeskActivity, DeskAnalytics } from "@/components/desk/LedgerPages";
import "../specimen.css";
import "../../desk/editorial.css";
import "@/components/desk/DeskHome.css";
import "@/components/desk/LedgerPages.css";

export const metadata: Metadata = { title: "Desk ledger specimen" };

/* Illustrative records. */
const counts = [3, 0, 5, 8, 2, 0, 0, 12, 21, 9, 4, 6, 14, 7];
const daily = counts.map((n, i) => ({ day: `2026-11-${String(25 + i).padStart(2, "0")}`.replace(/2026-11-(3[1-9])/, (_, d) => `2026-12-${String(Number(d) - 30).padStart(2, "0")}`), n }));
const analytics = { counts: { today: 7, last7: 73, last30: 214 }, truncated: false, daily,
  topPaths: [{ path: "/", n: 96 }, { path: "/voyage/magellan-elcano", n: 41 }, { path: "/chartroom", n: 28 }, { path: "/voyage/cook-first", n: 17 }, { path: "/about", n: 9 }] };
const feed = [
  { submission_id: 405, actor: "crew-review:terraveler-reviewer", action: "review", verdict: "support", findings: ["The passage matches the cited edition word for word."], created_at: "2026-12-08T08:12:00Z" },
  { submission_id: 398, actor: "vespuccibus", action: "appeal", verdict: null, findings: ["The rejected source is in the public domain since 1936."], created_at: "2026-12-07T19:40:00Z" },
  { submission_id: 391, actor: "editor-in-chief", action: "verdict", verdict: "approve", findings: null, created_at: "2026-12-07T10:05:00Z" },
];

export default function DeskLedgerSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-ledger" /><h1 className="dk-title">The ledger</h1>
      <p>The two Ledger pages in the night register, with illustrative records. Activity leads with the searches the atlas could not answer, the one thing here that asks for a decision. Analytics is history, so its figure stays quiet; the days are one series in brass, with the count written on the peak and on today.</p></div>
    <div className="desk-night"><DeskRail active="ledger" current="/desk?tab=overview">
      <DeskActivity
        demands={[{ label: "appealed", n: 1, alarm: true }, { label: "escalated", n: 0, alarm: true }, { label: "awaiting desk", n: 2 }, { label: "in crew review", n: 3 }, { label: "taken Waypoints, unfinished", n: 1 }]}
        ledger={[{ label: "approved", n: 18 }, { label: "rejected", n: 6 }, { label: "reviews given", n: 44 }, { label: "open Waypoints", n: 11 }, { label: "crew", n: 5, suffix: " active" }, { label: "suspended", n: 0 }]}
        unanswered={[{ id: 1, query: "Zheng He seventh voyage", hits: 4, last_seen: "2026-12-07T14:00:00Z" }, { id: 2, query: "Manila galleon route", hits: 2, last_seen: "2026-12-05T09:00:00Z" }]}
        feed={feed} />
      <DeskAnalytics analytics={analytics} />
    </DeskRail></div>
  </>;
}
