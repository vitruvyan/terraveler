import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// No JSX here on purpose: the test runner globs test/*.test.ts, and only
// .tsx/.jsx get esbuild's JSX parsing under tsx's loader — .ts does not,
// regardless of tsconfig's jsx option. React.createElement is the plain-TS
// escape hatch, not a stylistic choice.
import {
  PendingSourceProposals,
  decisionScope,
  SourceDossier,
  describeEndpoint,
  ReverificationStatus,
  type PendingProposal,
  type EndpointContext,
  type EndpointDossierEntry,
  type DossierEndpoint,
} from "../components/desk/SourceGovernance";

const h = React.createElement;

test("PendingSourceProposals — multi-intent proposals", async (t) => {
  const twoIntents: PendingProposal = {
    id: 4,
    target_url: "https://archive.org/",
    proposed_by_actor_type: "agent",
    proposed_by_actor_id: 2,
    endpoint_id: null,
    source_proposal_intents: [
      {
        voyage: "boudeuse-1766", waypoint: 11, region: null, person: null,
        reason: "Port Praslin log entry, cited at stage 11.",
        suggested_trust_mode: "item_verified", suggested_rights_class: "public_domain",
      },
      {
        voyage: "magellan-1519", waypoint: 3, region: null, person: null,
        reason: "Pigafetta's own account, relevant to stage 3.",
        suggested_trust_mode: "domain_trusted", suggested_rights_class: "public_domain",
      },
    ],
  };

  await t.test("shows every intent, not just the first", () => {
    const html = renderToStaticMarkup(h(PendingSourceProposals, { proposals: [twoIntents], busy: false }));
    assert.match(html, /Port Praslin log entry/, "first intent's reason must render");
    assert.match(html, /relevant to stage 3/, "second intent's reason must render too — this was intents[0] only before");
  });

  await t.test("blocks the verdict with an explanation before any click", () => {
    const html = renderToStaticMarkup(h(PendingSourceProposals, { proposals: [twoIntents], busy: false }));
    assert.match(html, /carries 2 distinct requests/i);
    assert.match(html, /can.t be resolved with a single verdict/i);
    // Both verdict buttons must be disabled — the RPC's own refusal,
    // surfaced before the POST rather than discovered from a failed one.
    const approveIdx = html.indexOf("Approve");
    const rejectIdx = html.indexOf("Reject");
    assert.ok(approveIdx > -1 && rejectIdx > -1);
    const approveTagStart = html.lastIndexOf("<button", approveIdx);
    const rejectTagStart = html.lastIndexOf("<button", rejectIdx);
    assert.match(html.slice(approveTagStart, approveIdx), /disabled=""/);
    assert.match(html.slice(rejectTagStart, rejectIdx), /disabled=""/);
  });

  await t.test("a single-intent proposal is unaffected: no refusal banner, verdict usable", () => {
    const oneIntent: PendingProposal = {
      ...twoIntents,
      id: 2,
      source_proposal_intents: [twoIntents.source_proposal_intents[0]],
    };
    const html = renderToStaticMarkup(h(PendingSourceProposals, { proposals: [oneIntent], busy: false }));
    assert.doesNotMatch(html, /can.t be resolved with a single verdict/i);
    assert.doesNotMatch(html, /distinct requests/i);
    const approveIdx = html.indexOf("Approve");
    const approveTagStart = html.lastIndexOf("<button", approveIdx);
    // Not disabled: the single intent's own reason prefills the form
    // (defaultForm, unchanged), so nothing here blocks the verdict.
    assert.doesNotMatch(html.slice(approveTagStart, approveIdx), /disabled=""/);
  });

  await t.test("a single intent with no stated reason still requires one before the verdict (pre-existing behaviour, untouched)", () => {
    const noReason: PendingProposal = {
      ...twoIntents,
      id: 5,
      source_proposal_intents: [{ ...twoIntents.source_proposal_intents[0], reason: null }],
    };
    const html = renderToStaticMarkup(h(PendingSourceProposals, { proposals: [noReason], busy: false }));
    const approveIdx = html.indexOf("Approve");
    const approveTagStart = html.lastIndexOf("<button", approveIdx);
    assert.match(html.slice(approveTagStart, approveIdx), /disabled=""/);
  });
});

test("PendingSourceProposals — endpoint_context (bug S1c)", async (t) => {
  const deduped: PendingProposal = {
    id: 4,
    target_url: "https://archive.org/",
    proposed_by_actor_type: "agent",
    proposed_by_actor_id: 2,
    endpoint_id: 10,
    source_proposal_intents: [{
      voyage: null, waypoint: null, region: null, person: null,
      reason: "A new item on a domain already trusted.",
      suggested_trust_mode: "domain_trusted", suggested_rights_class: "public_domain",
    }],
  };
  const ctx: Record<string, EndpointContext> = {
    "10": {
      host_pattern: "archive.org",
      trust_mode: "item_verified",
      status: "active",
      last_decision: {
        id: 10, decision_outcome: "approve", trust_mode: "item_verified",
        rights_class: "mixed", reason: "verified per item", timestamp: "2026-09-14T09:00:00Z",
      },
    },
  };

  await t.test("shown when endpoint_context has an entry for the proposal's endpoint_id", () => {
    const html = renderToStaticMarkup(h(PendingSourceProposals, {
      proposals: [deduped], busy: false, endpointContext: ctx,
    }));
    assert.match(html, /archive\.org/);
    assert.match(html, /already/);
    assert.match(html, /item_verified/);
    assert.match(html, /entire domain/i);
  });

  await t.test("the scope of the decision is the endpoint's whole pattern, and the host's mode is the default", () => {
    const wikisource: PendingProposal = {
      ...deduped, id: 25, target_url: "https://fr.wikisource.org/wiki/Voyage_de_La_Perouse",
      source_proposal_intents: [{ ...deduped.source_proposal_intents[0], suggested_trust_mode: "item_verified" }],
    };
    const trusted: Record<string, EndpointContext> = {
      "10": { host_pattern: ".wikisource.org", trust_mode: "domain_trusted", status: "active", last_decision: null },
    };
    assert.equal(decisionScope(wikisource.target_url, trusted["10"]), ".wikisource.org");
    const html = renderToStaticMarkup(h(PendingSourceProposals, {
      proposals: [wikisource], busy: false, endpointContext: trusted,
    }));
    assert.match(html, /Applies to <span class="dk-id">\.wikisource\.org<\/span>: the whole host, not only the URL above/);
    assert.match(html, /Approve for all of \.wikisource\.org/, "the button names what it rules on");
    // The agent suggested item_verified for one page; the form must not turn that into the host's default.
    assert.match(html, /<option value="domain_trusted" selected="">/);
    assert.match(html, /It stays <span class="dk-id">domain_trusted<\/span>/);
    assert.doesNotMatch(html, /type="checkbox"/, "no confirmation is asked while nothing changes");
  });

  await t.test("a refusal from the backend is printed on the card", () => {
    const html = renderToStaticMarkup(h(PendingSourceProposals, {
      proposals: [deduped], busy: false, endpointContext: ctx, errors: { 4: "a domain_trusted host cannot be narrowed" },
    }));
    assert.match(html, /role="alert">Not recorded\. a domain_trusted host cannot be narrowed/);
  });

  await t.test("with no standing and no suggestion nothing is preselected, so the widest mode is never a default", () => {
    const bare: PendingProposal = {
      ...deduped, id: 6, endpoint_id: null, target_url: "https://example.org/a",
      source_proposal_intents: [{ ...deduped.source_proposal_intents[0], suggested_trust_mode: null }],
    };
    const html = renderToStaticMarkup(h(PendingSourceProposals, { proposals: [bare], busy: false }));
    assert.match(html, /<option value="" selected="">choose…<\/option>/);
    const approveIdx = html.indexOf("Approve for all of example.org");
    assert.match(html.slice(html.lastIndexOf("<button", approveIdx), approveIdx), /disabled=""/);
  });

  await t.test("absent endpoint_context leaves behaviour unchanged (no crash, no notice)", () => {
    const html = renderToStaticMarkup(h(PendingSourceProposals, { proposals: [deduped], busy: false }));
    assert.doesNotMatch(html, /entire domain/i);
  });

  await t.test("a proposal whose endpoint_id has no matching context entry also renders plainly", () => {
    const html = renderToStaticMarkup(h(PendingSourceProposals, {
      proposals: [deduped], busy: false, endpointContext: {},
    }));
    assert.doesNotMatch(html, /entire domain/i);
  });
});

test("SourceDossier — intents nobody ruled on stay visible", async (t) => {
  const endpoints: DossierEndpoint[] = [
    { id: 10, host_pattern: "archive.org", match_type: "domain", status: "active", trust_mode: "item_verified", last_verified_at: null },
  ];
  const dossier: Record<string, EndpointDossierEntry> = {
    "10": {
      proposals: [
        {
          id: 3, target_url: "https://archive.org/verrazzano-letter", status: "resolved", endpoint_id: 10,
          source_proposal_intents: [{ voyage: null, waypoint: null, region: null, person: null, reason: "verified item", suggested_trust_mode: "item_verified", suggested_rights_class: "mixed" }],
        },
        {
          // Deduped onto the same endpoint after #3 settled it; never
          // itself resolved. This is the intent that used to disappear.
          id: 4, target_url: "https://archive.org/", status: "submitted", endpoint_id: 10,
          source_proposal_intents: [{ voyage: "boudeuse-1766", waypoint: 11, region: null, person: null, reason: "Port Praslin log", suggested_trust_mode: "item_verified", suggested_rights_class: "public_domain" }],
        },
      ],
      decisions: [
        {
          id: 10, decision_outcome: "approve", trust_mode: "item_verified", rights_class: "mixed",
          reason: "verified item", timestamp: "2026-09-14T09:00:00Z", proposal_id: null, endpoint_id: 10,
          evidence_snapshot: { proposal_id: 3 },
        },
      ],
    },
  };

  await t.test("the ruled proposal is marked ruled; the un-ruled one is marked not evaluated", () => {
    const html = renderToStaticMarkup(h(SourceDossier, { endpoints, dossier, unattachedDecisions: [] }));
    assert.match(html, /ruled approve/i);
    assert.match(html, /not evaluated/i);
    assert.match(html, /Port Praslin log/, "the un-ruled intent's own content must still be shown, not just its status");
  });

  await t.test("a flagged endpoint's status becomes a badge inside the dossier row, not a separate tab", () => {
    const flagged: DossierEndpoint[] = [
      { id: 5, host_pattern: "archive-mirror.example.org", match_type: "suffix", status: "quarantined", trust_mode: "domain_trusted", last_verified_at: null },
    ];
    const html = renderToStaticMarkup(h(SourceDossier, {
      endpoints: flagged, dossier: { "5": { proposals: [], decisions: [] } }, unattachedDecisions: [],
    }));
    assert.match(html, /archive-mirror\.example\.org/);
    assert.match(html, /quarantined/);
  });

  await t.test("decisions that never got an endpoint still appear, filed separately", () => {
    const html = renderToStaticMarkup(h(SourceDossier, {
      endpoints: [], dossier: {},
      unattachedDecisions: [{
        id: 11, decision_outcome: "reject", trust_mode: null, rights_class: "unknown",
        reason: "No stated licence found.", timestamp: "2026-09-13T09:00:00Z",
        proposal_id: 8, endpoint_id: null, source_endpoints: null,
        source_proposals: { target_url: "https://example-unlicensed.org/" },
      }],
    }));
    assert.match(html, /No stated licence found/);
    assert.match(html, /example-unlicensed\.org/);
  });
});

test("ReverificationStatus — a zero says which zero it is", async (t) => {
  const trustedEndpoints: DossierEndpoint[] = [
    { id: 10, host_pattern: "archive.org", match_type: "domain", status: "active", trust_mode: "item_verified", last_verified_at: null },
    { id: 5, host_pattern: "archive-mirror.example.org", match_type: "suffix", status: "quarantined", trust_mode: "domain_trusted", last_verified_at: null },
  ];

  await t.test("states plainly that the pipeline is not running, not 'no drift detected'", () => {
    const html = renderToStaticMarkup(h(ReverificationStatus, {
      endpoints: trustedEndpoints,
      drifts: [],
      evidence: { any_reverifications: false, any_drift_evaluations: false },
    }));
    assert.match(html, /reverification pipeline is not running/i);
    assert.doesNotMatch(html, /no drift detected/i);
    assert.match(html, /source_reverifications/);
    assert.match(html, /nothing has ever checked/i);
  });

  await t.test("once the pipeline has produced any row, it reports what exists instead", () => {
    const html = renderToStaticMarkup(h(ReverificationStatus, {
      endpoints: [
        { id: 10, host_pattern: "archive.org", match_type: "domain", status: "active", trust_mode: "item_verified", last_verified_at: "2026-09-01T00:00:00Z" },
      ],
      drifts: [],
      evidence: { any_reverifications: true, any_drift_evaluations: false },
    }));
    assert.doesNotMatch(html, /pipeline is not running/i);
    assert.match(html, /1 of 1 trusted source/i);
  });

  await t.test("no trusted source at all reads as nothing to reverify, not as a clean pass", () => {
    const html = renderToStaticMarkup(h(ReverificationStatus, {
      endpoints: [],
      drifts: [],
      evidence: { any_reverifications: false, any_drift_evaluations: false },
    }));
    assert.match(html, /No source is trusted yet/i);
  });
});

test("SourceDossier — every source row carries a description", async (t) => {
  const endpoint = (id: number, host: string): DossierEndpoint =>
    ({ id, host_pattern: host, match_type: "exact", status: "active", trust_mode: "item_verified", last_verified_at: null });
  const decision = (id: number, outcome: string, reason: string, timestamp: string) => ({
    id, decision_outcome: outcome, trust_mode: "item_verified", rights_class: "mixed",
    reason, timestamp, proposal_id: null, endpoint_id: 21, evidence_snapshot: null,
  });

  await t.test("the collapsed row shows the newest approval's reason, without opening it", () => {
    const html = renderToStaticMarkup(h(SourceDossier, {
      endpoints: [endpoint(21, "pares.cultura.gob.es")],
      dossier: { "21": { proposals: [], decisions: [
        decision(20, "approve", "An older account of this source.", "2026-09-20T09:00:00Z"),
        decision(25, "approve", "PARES is the official Spanish portal for archival descriptions.", "2026-09-28T11:26:00Z"),
      ] } },
      unattachedDecisions: [],
    }));
    const summary = html.slice(html.indexOf("<summary"), html.indexOf("</summary>"));
    assert.match(summary, /official Spanish portal/, "the newest approval's reason belongs in the summary");
    assert.doesNotMatch(summary, /older account/);
  });

  await t.test("a reject never describes the source; the proposal's own stated purpose stands in", () => {
    const entry: EndpointDossierEntry = {
      proposals: [{
        id: 9, target_url: "https://x.example/", status: "submitted", endpoint_id: 30,
        source_proposal_intents: [{ voyage: "pizarro-1532", waypoint: null, region: null, person: null,
          reason: "Contemporary Spanish administrative records.", suggested_trust_mode: null, suggested_rights_class: null }],
      }],
      decisions: [decision(31, "reject", "Not admissible.", "2026-09-01T09:00:00Z")],
    };
    assert.equal(describeEndpoint(entry), "Contemporary Spanish administrative records.");
  });

  await t.test("a source with nothing on file says so instead of passing for described", () => {
    const html = renderToStaticMarkup(h(SourceDossier, {
      endpoints: [endpoint(40, "bare.example.org")],
      dossier: { "40": { proposals: [], decisions: [] } },
      unattachedDecisions: [],
    }));
    assert.match(html, /No description on file/);
    assert.match(html, /src-dossier-desc is-missing/);
  });

  await t.test("a long reason is cut at a word boundary with an ellipsis", () => {
    const long = ("archival description ").repeat(40);
    const out = describeEndpoint({ proposals: [], decisions: [decision(50, "approve", long, "2026-09-28T09:00:00Z")] });
    assert.ok(out && out.length <= 262 && out.endsWith("…"), `got length ${out?.length}`);
    assert.doesNotMatch(out!, /descripti…$/, "must not cut mid-word");
  });
});

test("the Desk re-reads the source lists on its own while the sources section is open", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../app/desk/LegacyDesk.tsx", import.meta.url), "utf8");
  assert.match(src, /async function refreshGovernance\(\)/, "the governance read must be its own re-callable function");
  assert.match(src, /section !== "sources"\) return;/, "the refresh must only run while the sources section is open");
  assert.match(src, /setInterval\(tick, 30_000\)/);
  assert.match(src, /addEventListener\("visibilitychange", tick\)/, "and again when the tab returns to the foreground");
});
