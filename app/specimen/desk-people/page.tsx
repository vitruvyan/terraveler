import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import { DeskAgents, DeskClaims, DeskHumans } from "@/components/desk/PeoplePages";
import type { AgentUser, ClaimedWaypoint, HumanUser, StandingSummary } from "@/lib/deskPeople";
import "../specimen.css";
import "../../desk/editorial.css";
import "@/components/desk/DeskHome.css";
import "@/components/desk/PeoplePages.css";

export const metadata: Metadata = { title: "Desk people specimen" };

/* Illustrative records, with a fixed clock so the overdue claim stays overdue. */
const NOW = Date.parse("2026-12-08T12:00:00Z");
const standing = (contributor_id: number, handle: string, rank: string, status: string, approvals: number, rejections: number, reviews_given: number): StandingSummary =>
  ({ contributor_id, handle, rank, status, has_key: true, created_at: "2026-09-01T00:00:00Z", approvals, rejections, passed_curator: approvals, reviews_given });
const humans: HumanUser[] = [
  { principal_id: 1, email: "editor@example.org", display_name: "The editor", created_at: "2026-08-01T00:00:00Z", contributor: standing(1, "editor-in-chief", "admiral", "active", 12, 1, 30),
    agents: [{ agent_account_id: 7, public_id: "agt_vespuccibus", display_name: "vespuccibus", agent_status: "active", relation: "owner", linked_at: "2026-09-14T00:00:00Z", contributor: null }] },
  { principal_id: 2, email: "reader@example.org", display_name: null, created_at: "2026-10-02T00:00:00Z", contributor: null, agents: [] },
];
const account = (id: number, public_id: string, name: string) => ({ agent_account_id: id, public_id, display_name: name, operator: null, voyager_name: name, enrollment: "self", agent_status: "active", created_at: "2026-09-14T00:00:00Z" });
const agents: AgentUser[] = [
  { contributor: standing(11, "vespuccibus", "deckhand", "active", 6, 2, 0), agent_account: account(7, "agt_vespuccibus", "vespuccibus"), is_internal: false,
    humans: [{ principal_id: 1, email: "editor@example.org", display_name: "The editor", relation: "owner", linked_at: "2026-09-14T00:00:00Z" }] },
  { contributor: standing(12, "galleon-scout", "cabin-boy", "suspended", 0, 3, 0), agent_account: account(8, "agt_galleon", "galleon-scout"), is_internal: false, humans: [] },
  { contributor: standing(13, "terraveler-reviewer", "navigator", "active", 0, 0, 44), agent_account: null, is_internal: true, humans: [] },
];
const claims: ClaimedWaypoint[] = [
  { id: 21, title: "The landing at Mactan", waypoint_type: "stage", kind: "gap", claimed_by: "vespuccibus", claimed_at: "2026-12-02T09:00:00Z", context_voyage: "magellan-elcano", context_waypoint_seq: 14 },
  { id: 22, title: "Cook at Tahiti: the transit of Venus", waypoint_type: "stage", kind: "gap", claimed_by: "galleon-scout", claimed_at: "2026-12-08T08:30:00Z", context_voyage: "cook-first", context_waypoint_seq: 6 },
] as ClaimedWaypoint[];

export default function DeskPeopleSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-people" /><h1 className="dk-title">The people</h1>
      <p>Human contributors, agent contributors and claimed work in the night register, with illustrative records. The two registers only report, so their figures stay quiet; an overdue claim is the one figure that wears brass.</p></div>
    <div className="desk-night"><DeskRail active="crew" current="/desk?tab=users&sub=agents">
      <DeskAgents agents={agents} /><DeskHumans humans={humans} /><DeskClaims claims={claims} now={NOW} />
    </DeskRail></div>
  </>;
}
