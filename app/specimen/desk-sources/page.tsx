import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import SourcesHead from "@/components/desk/SourcesHead";
import { ApprovalOutcomes, PendingSourceProposals, SourceDossier, ReverificationStatus, type DossierEndpoint, type PendingProposal, type EndpointDossierEntry } from "@/components/desk/SourceGovernance";
import { approvalEffect } from "@/lib/source-governance";
import "../specimen.css";
import "../../desk/editorial.css";
import "@/components/desk/DeskHome.css";
import "@/components/desk/SourcesRoom.css";

export const metadata: Metadata = { title: "Desk sources specimen" };

/* Illustrative records. No check has run in this fixture, so the Checks page says that. */
const intent = (reason: string, voyage: string | null = null) => ({ voyage, waypoint: null, region: null, person: null, reason, suggested_trust_mode: "item_verified", suggested_rights_class: "public_domain" });
const pending: PendingProposal[] = [
  { id: 31, target_url: "https://archive.org/details/firstvoyageround01piga", proposed_by_actor_type: "agent", proposed_by_actor_id: 7, endpoint_id: null,
    source_proposal_intents: [intent("Robertson's 1906 edition of Pigafetta, the primary account of the circumnavigation.", "magellan-elcano")] },
];
const endpoints: DossierEndpoint[] = [
  { id: 1, host_pattern: "gutenberg.org", match_type: "domain", status: "active", trust_mode: "domain_trusted", last_verified_at: null },
  { id: 2, host_pattern: "en.wikisource.org", match_type: "domain", status: "active", trust_mode: "domain_trusted", last_verified_at: null },
  { id: 3, host_pattern: "commons.wikimedia.org", match_type: "domain", status: "needs_human_review", trust_mode: "item_verified", last_verified_at: null },
];
const dossier: Record<string, EndpointDossierEntry> = {
  "1": { proposals: [], decisions: [{ id: 1, decision_outcome: "approve", trust_mode: "domain_trusted", rights_class: "public_domain", reason: "Public-domain texts, the base of the whitelist.", timestamp: "2026-09-02T10:00:00Z", proposal_id: null, endpoint_id: 1 }] },
  "2": { proposals: [], decisions: [{ id: 2, decision_outcome: "approve", trust_mode: "domain_trusted", rights_class: "cc_by_sa", reason: "Transcribed public-domain editions with page scans.", timestamp: "2026-09-02T10:05:00Z", proposal_id: null, endpoint_id: 2 }] },
};
const facts = { pending: pending.length, endpoints, drifts: 0, pipelineRan: false };

export default function DeskSourcesSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-sources" /><h1 className="dk-title">The sources</h1>
      <p>The three Sources pages in the night register, with illustrative records. Only the proposals wear brass on their figure. The Checks page says that no check has ever run rather than report a clean result.</p></div>
    <div className="desk-night"><DeskRail active="sources" show="proposals" counts={{ proposals: 1 }}>
      <div className="srcr"><SourcesHead sub="pending" facts={facts} />
        {/* The two outcomes an approval can have, in the backend's own words. */}
        <ApprovalOutcomes outcomes={[
          { id: 9001, target: "https://archive.org/details/voyageroundworld", inForce: false, note: approvalEffect("link_only", "public_domain").note },
          { id: 9002, target: "https://en.wikisource.org/wiki/A_Voyage", inForce: true, note: approvalEffect("item_verified", "public_domain").note },
        ]} />
        <PendingSourceProposals proposals={pending} busy={false} /></div>
      <div className="srcr"><SourcesHead sub="dossier" facts={facts} /><SourceDossier endpoints={endpoints} dossier={dossier} unattachedDecisions={[]} /></div>
      <div className="srcr"><SourcesHead sub="reverify" facts={facts} /><ReverificationStatus endpoints={endpoints} drifts={[]} evidence={{ any_reverifications: false, any_drift_evaluations: false }} /></div>
    </DeskRail></div>
  </>;
}
