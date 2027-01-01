export type MatchType = "exact" | "suffix";
export type LifecycleStatus = "discovered" | "proposed" | "triaging" | "assessing" | "policy_check" | "active" | "needs_human_review" | "quarantined" | "rejected" | "retired";
export type TrustMode = "domain_trusted" | "collection_trusted" | "item_verified" | "link_only";
export type RightsScopeType = "endpoint" | "collection" | "item";
export type RightsClass = "public_domain" | "creative_commons" | "mixed" | "in_copyright" | "unknown";
export type VerificationStrategy = "none" | "archive_org_metadata" | "wikimedia_api" | "pares_description" | "ntrs_citation" | "nasa_page";

export interface EvidenceSnapshot {
  rights_scope_type: RightsScopeType;
  rights_scope_identifier?: string;
  rights_class: RightsClass;
  rights_identifier?: string;
  rights_uri?: string;
  rights_statement_url?: string;
  rights_statement_hash: string;
}

export interface SourceInstitution {
  id: number;
  slug: string;
  name: string;
  country?: string;
  primary_languages: string[];
}

export interface SourceEndpoint {
  id: number;
  institution_id: number;
  host_pattern: string;
  match_type: MatchType;
  status: LifecycleStatus;
  trust_mode: TrustMode | null; // Nullable for records without active trust decisions
}

export interface SourceCollection {
  id: number;
  endpoint_id: number;
  name: string;
  path_prefix?: string;
  status: LifecycleStatus;
  trust_mode: TrustMode | null; // Nullable
}

export interface SourceAccessRule {
  id: number;
  endpoint_id?: number;
  collection_id?: number;
  allowed_hosts: string[];
  path_patterns: string[];
  collection_identifiers: string[];
  api_endpoints: string[];
  verification_strategy: VerificationStrategy;
  expected_redirect_hosts: string[];
}

export interface SourceProposal {
  id: number;
  target_url: string;
  proposed_by_actor_type: "human" | "agent"; // Removed system proposals
  proposed_by_actor_id: number;
  endpoint_id?: number;
  collection_id?: number;
  // "resolved" is the historical terminal value (9 rows predating the
  // approved/rejected split -- see source_proposal_resolution_authority.sql);
  // mcp_resolve_source_proposal now writes "approved"/"rejected" instead.
  status: "submitted" | "resolved" | "approved" | "rejected";
}

export interface SourcePolicyDecision {
  id: number;
  endpoint_id?: number;
  collection_id?: number;
  trust_mode: TrustMode;
  rights_class: RightsClass;
  rights_identifier?: string;
  rights_uri?: string;
  evidence_snapshot: EvidenceSnapshot; // Strongly typed
  carta_version: string;
  decided_by_actor_type: "system" | "human";
  decided_by_actor_id: number | null; // Nullable bigint (null when system)
  reason: string;
}

// ----------------------------------------------------------------------------
// Phase 2A: Seed Representation of Existing Whitelist
// Exactly matching the deterministic Python whitelist into the relational model.
// ----------------------------------------------------------------------------

export const SEED_INSTITUTIONS: SourceInstitution[] = [
  { id: 1, slug: "gutenberg", name: "Project Gutenberg", primary_languages: ["en"] },
  { id: 2, slug: "runeberg", name: "Project Runeberg", primary_languages: ["sv", "no", "da"] },
  { id: 3, slug: "wikimedia", name: "Wikimedia Foundation", primary_languages: ["mul"] },
  { id: 4, slug: "archive-org", name: "Internet Archive", primary_languages: ["mul"] }
];

export const SEED_ENDPOINTS: SourceEndpoint[] = [
  { id: 1, institution_id: 1, host_pattern: "gutenberg.org", match_type: "exact", status: "active", trust_mode: "domain_trusted" },
  { id: 2, institution_id: 1, host_pattern: "www.gutenberg.org", match_type: "exact", status: "active", trust_mode: "domain_trusted" },
  { id: 3, institution_id: 1, host_pattern: "gutendex.com", match_type: "exact", status: "active", trust_mode: "domain_trusted" },
  { id: 4, institution_id: 2, host_pattern: "runeberg.org", match_type: "exact", status: "active", trust_mode: "domain_trusted" },
  { id: 5, institution_id: 3, host_pattern: ".wikisource.org", match_type: "suffix", status: "active", trust_mode: "domain_trusted" },
  { id: 6, institution_id: 3, host_pattern: ".wikipedia.org", match_type: "suffix", status: "active", trust_mode: "domain_trusted" },
  // Exact legacy semantics: .wikimedia.org is a pure ALLOWED_SUFFIXES domain_trusted with mixed licensing,
  // without any custom api access rules or item verification requirement.
  { id: 7, institution_id: 3, host_pattern: ".wikimedia.org", match_type: "suffix", status: "active", trust_mode: "domain_trusted" },
  { id: 8, institution_id: 4, host_pattern: "archive.org", match_type: "exact", status: "active", trust_mode: "item_verified" },
  { id: 9, institution_id: 4, host_pattern: "www.archive.org", match_type: "exact", status: "active", trust_mode: "item_verified" }
];

export const SEED_ACCESS_RULES: SourceAccessRule[] = [
  { id: 1, endpoint_id: 8, allowed_hosts: ["archive.org"], path_patterns: [], collection_identifiers: [], api_endpoints: ["https://archive.org/metadata/"], verification_strategy: "archive_org_metadata", expected_redirect_hosts: [] },
  { id: 2, endpoint_id: 9, allowed_hosts: ["www.archive.org"], path_patterns: [], collection_identifiers: [], api_endpoints: ["https://archive.org/metadata/"], verification_strategy: "archive_org_metadata", expected_redirect_hosts: [] }
];

const mock_evidence: EvidenceSnapshot = { rights_scope_type: "endpoint", rights_statement_hash: "mock", rights_class: "public_domain" };
const decided_by = { decided_by_actor_type: "system" as const, decided_by_actor_id: null };

export const SEED_DECISIONS: SourcePolicyDecision[] = [
  { id: 1, endpoint_id: 1, trust_mode: "domain_trusted", rights_class: "public_domain", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Gutenberg is entirely PD.", evidence_snapshot: mock_evidence },
  { id: 2, endpoint_id: 2, trust_mode: "domain_trusted", rights_class: "public_domain", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Gutenberg is entirely PD.", evidence_snapshot: mock_evidence },
  { id: 3, endpoint_id: 3, trust_mode: "domain_trusted", rights_class: "public_domain", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Gutenberg is entirely PD.", evidence_snapshot: mock_evidence },
  { id: 4, endpoint_id: 4, trust_mode: "domain_trusted", rights_class: "public_domain", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Runeberg is entirely PD.", evidence_snapshot: mock_evidence },
  { id: 5, endpoint_id: 5, trust_mode: "domain_trusted", rights_class: "public_domain", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Wikisource suffix is PD.", evidence_snapshot: mock_evidence },
  { id: 6, endpoint_id: 6, trust_mode: "domain_trusted", rights_class: "creative_commons", rights_identifier: "CC-BY-SA-4.0", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Wikipedia suffix is CC-BY-SA-4.0.", evidence_snapshot: { ...mock_evidence, rights_class: "creative_commons" } },
  { id: 7, endpoint_id: 7, trust_mode: "domain_trusted", rights_class: "mixed", rights_identifier: "per-file (PD/CC, verified)", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Wikimedia Commons is per-file PD/CC.", evidence_snapshot: { ...mock_evidence, rights_class: "mixed" } },
  { id: 8, endpoint_id: 8, trust_mode: "item_verified", rights_class: "mixed", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Internet Archive requires per-item metadata validation.", evidence_snapshot: { ...mock_evidence, rights_class: "mixed" } },
  { id: 9, endpoint_id: 9, trust_mode: "item_verified", rights_class: "mixed", carta_version: "0.7", ...decided_by, reason: "Legacy whitelist: Internet Archive requires per-item metadata validation.", evidence_snapshot: { ...mock_evidence, rights_class: "mixed" } }
];

/**
 * Deterministic Trust Resolver (Phase 2A Simulation Engine).
 * Proves that the new relational domain model perfectly captures the legacy 
 * hardcoded whitelist rules without altering their security boundaries.
 */
export function resolveTrust(url: string, endpoints: readonly SourceEndpoint[] = SEED_ENDPOINTS) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null; // Invalid URL
  }
  
  const host = parsed.host.toLowerCase();

  // 1. Try exact matches first
  let endpoint = endpoints.find(e => e.match_type === "exact" && e.host_pattern === host);
  
  // 2. Try suffix matches if no exact match (must match .suffix exactly, not just substring)
  if (!endpoint) {
    endpoint = endpoints.find(e => e.match_type === "suffix" && host.endsWith(e.host_pattern));
  }

  // 3. Not found in governance registry -> rejected
  if (!endpoint || endpoint.status !== "active") return null;

  const rule = SEED_ACCESS_RULES.find(r => r.endpoint_id === endpoint!.id) || { verification_strategy: "none" };
  const decision = SEED_DECISIONS.find(d => d.endpoint_id === endpoint!.id);

  return {
    endpoint,
    rule,
    decision
  };
}

// ----------------------------------------------------------------------------
// The live registry: what an editor's approval actually does.
//
// The seeds above are the nine hosts the hardcoded whitelist has always
// known. Approving a source through the Desk or the Telegram button writes a
// row to `source_endpoints` — and until this, nothing that ENFORCES trust
// read that table, so an approval was a record with no effect (eight
// sources, PARES among them, sat approved and unusable). effectiveEndpoints()
// is the join between the two: what the database says is active, restricted
// to approvals that are actually safe to act on.
// ----------------------------------------------------------------------------

/** One approval as the registry read reports it. */
export interface RegistryRow {
  id: number;
  institution_id: number | null;
  host_pattern: string;
  match_type: MatchType;
  status: LifecycleStatus;
  trust_mode: TrustMode | null;
  /** rights_class of this endpoint's newest APPROVE decision; null if none. */
  rights_class: RightsClass | null;
  /** source_policy_decisions.id of that approve decision; null if none. */
  decision_id?: number | null;
}

// A host as a hostname, not as anything a URL parser could read differently:
// lowercase labels, no userinfo/port/path/query, at least two labels. A stored
// pattern that is not this can never equal a parsed URL host, so it must not
// be able to match by suffix either.
const LABEL = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
const EXACT_HOST_RE = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);
const SUFFIX_HOST_RE = new RegExp(`^\\.${LABEL}(?:\\.${LABEL})+$`);

/**
 * A registry pattern the resolver may match against. A suffix pattern must be
 * a dot plus at least two labels: `endsWith("com")` would trust every .com
 * host and `endsWith("")` every host at all, so a row like that — however it
 * got into the table — is inert rather than catastrophic.
 */
export function isWellFormedPattern(matchType: MatchType, hostPattern: string): boolean {
  if (matchType === "exact") return EXACT_HOST_RE.test(hostPattern);
  if (matchType === "suffix") return SUFFIX_HOST_RE.test(hostPattern);
  return false;
}

/**
 * Whether a registry row may act as an endpoint. Fail-closed on every axis:
 *
 *  - only `active` endpoints (retired/quarantined/needs_human_review never),
 *    and only with a well-formed host pattern;
 *  - only trust modes this layer can honour from the host. `domain_trusted`,
 *    `collection_trusted` and `item_verified` — see effectiveMode for what
 *    each means here. `link_only` means "cite, never ingest": it may never
 *    be fetched on the strength of the host;
 *  - an approval must be IN FORCE: the row's newest decision is an approve
 *    (rights_class is null otherwise) and its rights are not `in_copyright`.
 */
export function isEffective(row: RegistryRow): boolean {
  if (row.status !== "active") return false;
  if (!isWellFormedPattern(row.match_type, row.host_pattern)) return false;
  if (row.rights_class === null || row.rights_class === "in_copyright") return false;
  return row.trust_mode === "item_verified" || row.trust_mode === "domain_trusted" || row.trust_mode === "collection_trusted";
}

/**
 * The trust this layer grants a row. `domain_trusted` with KNOWN rights is
 * wholesale trust, as ever. `domain_trusted` with rights `unknown` is NOT: "this
 * whole domain is safe to ingest unattended" cannot rest on rights nobody has
 * established — and the editor, who cannot know a library's licences, cannot
 * be required to. It is in force at the level that needs no such knowledge:
 * governed, but per item (`item_verified`). The Curator then reads each item's
 * licence and, where it cannot be read, applies the default profile — a brief
 * attributed quotation, never ingested (Magna Carta §3.2; ingest/licence.py).
 * An approval used to sit inert until someone could state a licence, which for
 * an editor who cannot is forever.
 */
export function effectiveMode(row: RegistryRow): TrustMode | null {
  if (row.trust_mode === "domain_trusted" && row.rights_class === "unknown")
    return "item_verified";
  // `collection_trusted` says "one collection of this host is safe". This layer
  // has no collection catalogue to match a URL against, so it cannot tell
  // whether an item is inside it — and it must never widen to the whole host.
  // It is in force at the level that needs no such match: governed, checked
  // per item, no raw retention (sourceTextRetentionAllowed admits only
  // domain_trusted). An editor's approval of a collection used to be recorded,
  // active, and ignored by every fetch (PARES, 2026-12-09).
  if (row.trust_mode === "collection_trusted") return "item_verified";
  return row.trust_mode;
}

/**
 * Why a host is NOT an effective endpoint, in words an agent can act on — so a
 * refusal names its cause instead of one message for every cause. Pure: takes
 * the registry rows as read. `unknown_host` when no row matches at all.
 */
export function refusalReason(host: string, rows: readonly RegistryRow[]): { code: string; message: string } {
  const h = host.toLowerCase();
  const matches = rows.filter(r =>
    (r.match_type === "exact" && r.host_pattern === h) ||
    (r.match_type === "suffix" && isWellFormedPattern("suffix", r.host_pattern) && h.endsWith(r.host_pattern)));
  if (matches.length === 0)
    return {
      code: "unknown_host",
      message: `${JSON.stringify(h)} is not a registered Terraveler source (unknown host). Propose it with suggest_source; until an editor approves it, it can only be cited`,
    };
  // The most specific row speaks: exact before suffix, then the newest.
  const r = [...matches].sort((a, b) => (a.match_type === b.match_type ? b.id - a.id : a.match_type === "exact" ? -1 : 1))[0];
  const where = `endpoint #${r.id} (${r.host_pattern})`;
  if (r.status !== "active")
    return { code: "endpoint_not_active", message: `${where} is registered but its status is ${r.status}, not active, so it is not usable for fetch` };
  if (!isWellFormedPattern(r.match_type, r.host_pattern))
    return { code: "malformed_pattern", message: `${where} has a malformed host pattern and is inert` };
  if (r.rights_class === null)
    return { code: "no_approval_in_force", message: `${where} is active but no approve decision with a rights class is in force on it (its newest decision is not an approval); an editor must re-approve it` };
  if (r.rights_class === "in_copyright")
    return { code: "in_copyright", message: `${where} is approved but its rights class is in_copyright: recorded, not in force; link and cite only, never fetched` };
  if (r.trust_mode === "link_only")
    return { code: "link_only", message: `${where} has trust mode link_only: Terraveler cites it but never fetches or ingests it` };
  return { code: "trust_mode_unusable", message: `${where} has trust mode ${r.trust_mode ?? "none"}, which does not admit fetching` };
}

/**
 * What an editor's approval of a source will actually do, so the Desk can say
 * so at the moment of approving instead of leaving an "approved, active" source
 * that nothing uses. `in_force` is isEffective for the row the approval writes.
 */
export function approvalEffect(trustMode: string, rightsClass: string): { in_force: boolean; mode: TrustMode | null; note: string } {
  const row: RegistryRow = {
    id: 0, institution_id: null, host_pattern: "approval.example", match_type: "exact", status: "active",
    trust_mode: trustMode as TrustMode, rights_class: rightsClass as RightsClass,
  };
  if (rightsClass === "in_copyright")
    return { in_force: false, mode: null, note: "Recorded, but not in force: rights class in_copyright means link and cite only; nothing will be fetched." };
  if (trustMode === "link_only")
    return { in_force: false, mode: null, note: "Recorded as link_only: Terraveler will cite this source but never fetch it. Choose item_verified to allow reading." };
  if (!isEffective(row))
    return { in_force: false, mode: null, note: `Recorded, but trust mode ${trustMode} is not in force; nothing will be fetched.` };
  const mode = effectiveMode(row);
  return {
    in_force: true, mode,
    note: mode === trustMode
      ? `In force as ${mode}.`
      : `In force as ${mode}, not wider: raw text is never retained, and only a fetcher that knows this host can read it.`,
  };
}

/**
 * The endpoints in force: the seed floor, corrected by the registry, plus
 * every effective registry row. For a seed host:
 *
 *  - no registry row at all → kept. An empty or partial registry never leaves
 *    the site trusting LESS than the hardcoded whitelist it has always
 *    enforced (the registry can add trust through an approval a human made;
 *    it is not required to re-state the nine hosts to keep them);
 *  - a row that is not active (quarantined, retired, under review) → dropped:
 *    revocation must work, or approval would be a one-way ratchet;
 *  - an active row → the REGISTRY's trust mode governs, so an editor
 *    downgrading `.wikimedia.org` to link_only takes it out of fetching. A
 *    downgrade to a mode this layer cannot honour by host alone, or a rights
 *    class of in_copyright, drops the host.
 */
export function effectiveEndpoints(rows: readonly RegistryRow[]): SourceEndpoint[] {
  const byKey = new Map<string, RegistryRow>();
  for (const r of rows) byKey.set(`${r.match_type}:${r.host_pattern}`, r);

  const out: SourceEndpoint[] = [];
  for (const seed of SEED_ENDPOINTS) {
    const live = byKey.get(`${seed.match_type}:${seed.host_pattern}`);
    if (!live) {
      out.push(seed);
      continue;
    }
    if (live.status !== "active") continue;
    if (live.rights_class === "in_copyright") continue;
    if (live.trust_mode !== "domain_trusted" && live.trust_mode !== "item_verified") continue;
    // A seed host keeps the trust it has always had (gutenberg, Wikipedia…): the
    // per-item downgrade below is for hosts an editor approved with rights
    // nobody could state, not for the floor that search relies on. A
    // seed host set to collection_trusted is dropped, as before: its fetchers
    // read any URL on the host, so "one collection" cannot be honoured there.
    out.push({ ...seed, trust_mode: live.trust_mode });
  }
  const seedKeys = new Set(SEED_ENDPOINTS.map(e => `${e.match_type}:${e.host_pattern}`));
  for (const r of rows) {
    if (seedKeys.has(`${r.match_type}:${r.host_pattern}`)) continue;
    if (!isEffective(r)) continue;
    out.push({
      id: r.id,
      institution_id: r.institution_id ?? 0,
      host_pattern: r.host_pattern,
      match_type: r.match_type,
      status: "active",
      trust_mode: effectiveMode(r),
    });
  }
  return out;
}