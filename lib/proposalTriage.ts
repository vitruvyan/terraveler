/**
 * Proposal triage, the deterministic part (docs/AGENT_TASK_QUEUE.md section 9
 * step 1, slice 17). Zero tokens: no model is called here. A proposal is
 * either settled by a rule (duplicate of an existing voyage, junk, out of
 * scope, no PD/CC source plausible) or handed on as `needs_model_judgment`
 * to the model node of slice 18.
 *
 * Every reason is a server-authored code plus English text. The proposer's own
 * words are never echoed back; the only variable part is the slug of an
 * existing voyage, which the server owns.
 *
 * Gated by PROPOSAL_TRIAGE_ENABLED. The pure checks need no backend; the
 * recording RPC (supabase/agent_proposal_triage.sql) and the
 * editorial_proposal_triage table (agent_task_queue.sql) must be applied first.
 */
import { ATLAS } from "./voyages";
import ALIASES from "../vocab/voyage_aliases.json";

export const proposalTriageEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  (env.PROPOSAL_TRIAGE_ENABLED ?? "").trim() === "1";

export const TRIAGER = { agent_key: "deterministic-triage", version: "1", model: null } as const;

/** Voyages beginning at or after this year have no contemporaneous PD narrative. */
export const COPYRIGHT_HORIZON_YEAR = 1950;

export type TriageOutcome = "duplicate" | "rejected" | "needs_model_judgment";
export type TriageReason = [level: "error" | "info", code: string, message: string];

export interface TriageInput { title?: unknown; description?: unknown; kind?: unknown }
export interface VoyageRef { slug: string; title: string; navigator: string; years: string }

export interface TriageResult {
  outcome: TriageOutcome;
  /** Existing voyage slug, only when outcome is "duplicate". */
  of: string | null;
  /** The decisive code, or "passed_deterministic_checks". */
  code: string;
  reasons: TriageReason[];
  checks: {
    junk: { hit: boolean; code?: string };
    duplicate: { hit: boolean; of?: string; via?: string };
    scope: { hit: boolean; code?: string };
    /** A hint for the model node (slice 18), never a decision. */
    sources: { hit: boolean; hint?: string; year?: number };
    /** Weak evidence of a duplicate (bare surname, slug stem, one typo): a hint, never a decision. */
    possible_duplicate_of?: string;
  };
}

// ---------------------------------------------------------------- normalise
export function normalise(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

/** Ordinary words one typo away from a name (voyages/voyager); never fuzzy-matched. */
const COMMON_WORDS = new Set(["voyages", "voyager", "voyaged", "voyagers", "coasts", "captain", "journey", "journeys"]);

/** Does `needle` (normalised, one or more words) occur in `hay` as whole words, allowing one typo in a long single word? */
function containsPhrase(hayTokens: string[], needle: string): boolean {
  const n = needle.split(" ").filter(Boolean);
  if (!n.length) return false;
  for (let i = 0; i + n.length <= hayTokens.length; i++) {
    let ok = true;
    for (let k = 0; k < n.length && ok; k++) {
      const h = hayTokens[i + k], w = n[k];
      ok = h === w || (w.length >= 7 && h.length >= 7 && !COMMON_WORDS.has(h) && levenshtein(h, w) <= 1);
    }
    if (ok) return true;
  }
  return false;
}

// -------------------------------------------------------------------- junk
const KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "qazwsxedc"];
const JUNK_WORDS = new Set(["test", "testing", "prova", "foo", "bar", "baz", "lorem", "ipsum", "xxx", "asdf"]);

// Only what is certain: nothing, keyboard mash, one repeated character, placeholder words.
// Short or unusual titles ("Ra II", "Kon-Tiki") are real voyages and go on to the model.
function junkCode(title: string): string | null {
  const t = normalise(title);
  const flat = t.replace(/ /g, "");
  if (!flat) return "empty_title";
  if (KEYBOARD_ROWS.some((r) => flat.length >= 3 && (r.includes(flat) || r.split("").reverse().join("").includes(flat)))) return "keyboard_mash";
  if (flat.length >= 3 && /^(.)\1+$/.test(flat)) return "repeated_character";
  if (t.split(" ").every((w) => JUNK_WORDS.has(w))) return "placeholder_text";
  return null;
}

// ------------------------------------------------------------------- scope
const NOT_A_VOYAGE = [
  "casino", "viagra", "bitcoin", "crypto", "forex", "betting", "scommesse", "recipe", "ricetta", "seo service",
  "buy now", "discount", "coupon", "porn", "escort", "loan", "football", "calcio mercato", "election", "weight loss",
];
const TRAVEL_CUES = [
  "voyage", "voyages", "expedition", "journey", "travel", "traveller", "traveler", "navigat", "sail", "circumnavigat", "explor",
  "crossing", "pilgrim", "route", "trek", "ship", "fleet", "mission", "odyssey", "discovery", "voyager", "caravan", "ocean", "sea",
  "viaggio", "viaggi", "spedizione", "esplorazione", "navigazione", "traversata", "pellegrinaggio", "nave", "mare",
  "viaje", "expedicion", "exploracion", "voyage", "traversee", "reise", "entdeck", "viagem",
];

function outOfScope(text: string): string | null {
  const n = " " + normalise(text) + " ";
  const bad = NOT_A_VOYAGE.some((w) => n.includes(" " + w + " ") || (w.includes(" ") && n.includes(w)));
  if (!bad) return null;
  const cue = TRAVEL_CUES.some((c) => n.includes(c));
  return cue ? null : "not_a_voyage";
}

// ----------------------------------------------------------------- sources
const PD_SOURCE_CUES = ["gutenberg", "wikisource", "wikipedia", "commons", "public domain", "creative commons", "nasa", "dominio pubblico"];
// A year is a four-digit number 1000-2100 not glued to digits or followed by a unit ("2000 km").
const YEAR_RE = /(?<![\d.,])(1\d{3}|20\d{2}|2100)(?![\d,]|\.\d|\s*(?:km|kilomet\w*|m|metres|meters|miles?|mi|nm|kg|ft|feet|days?|men|years?|tons?|tonnes?|people|ships?)\b)/gi;

/** A hint only: the period falls after the copyright horizon and no PD/CC source family is named. */
function noPdSourceHint(title: string, description: string): { hint: string; year: number } | null {
  const text = `${title} ${description}`;
  const years = [...text.matchAll(YEAR_RE)].map((m) => Number(m[1]));
  if (!years.length) return null;
  const earliest = Math.min(...years);
  if (earliest < COPYRIGHT_HORIZON_YEAR) return null;
  if (PD_SOURCE_CUES.some((c) => normalise(text).includes(c))) return null;
  return { hint: "period_after_copyright_horizon", year: earliest };
}

// --------------------------------------------------------------- duplicates
function surnames(v: VoyageRef): string[] {
  const nav = normalise(v.navigator.replace(/\([^)]*\)/g, " ")).split(" ").filter((w) => w.length >= 4 && !/^\d+$/.test(w));
  const stem = normalise(v.slug.replace(/-\d+$/, "").replace(/-/g, " "));
  const out = new Set<string>();
  if (nav.length) out.add(nav[nav.length - 1]);
  if (stem.length >= 4) out.add(stem);
  return [...out];
}

const ALIAS_TABLE = ALIASES as unknown as Record<string, string[] | string>;

/** Certain: the whole normalised title is a voyage slug, a voyage title or an alias. */
function findDuplicate(title: string, voyages: readonly VoyageRef[]): { of: string; via: string } | null {
  const nt = normalise(title);
  if (!nt) return null;
  for (const v of voyages) {
    if (nt === v.slug.replace(/-/g, " ")) return { of: v.slug, via: "exact_slug" };
    if (nt === normalise(v.title)) return { of: v.slug, via: "exact_title" };
    const al = ALIAS_TABLE[v.slug];
    if (Array.isArray(al) && al.some((a) => normalise(a) === nt)) return { of: v.slug, via: "exact_alias" };
  }
  return null;
}

/** Uncertain: a surname, slug stem or near-miss name inside the title. A hint for the model node. */
function findPossibleDuplicate(title: string, voyages: readonly VoyageRef[]): string | null {
  const tokens = normalise(title).split(" ").filter(Boolean);
  for (const v of voyages) {
    const names = new Set<string>(surnames(v));
    const al = ALIAS_TABLE[v.slug];
    if (Array.isArray(al)) for (const a of al) names.add(normalise(a));
    names.add(normalise(v.navigator.replace(/\([^)]*\)/g, " ")));
    if ([...names].some((nm) => nm && containsPhrase(tokens, nm))) return v.slug;
  }
  return null;
}

// ---------------------------------------------------------------- triage
const MSG: Record<string, string> = {
  empty_title: "The proposal has no usable title.",
  keyboard_mash: "The title looks like keyboard noise, not a voyage.",
  repeated_character: "The title is a repeated character, not a voyage.",
  placeholder_text: "The title is placeholder text, not a voyage.",
  not_a_voyage: "The proposal is not about a voyage, an expedition or a journey, which is what Terraveler records.",
  duplicate_of_voyage: "This matches a voyage that already exists in the atlas.",
};

export function triageProposal(input: TriageInput, voyages: readonly VoyageRef[] = ATLAS): TriageResult {
  const title = String(input?.title ?? ""), description = String(input?.description ?? "");
  const checks: TriageResult["checks"] = {
    junk: { hit: false }, duplicate: { hit: false }, scope: { hit: false }, sources: { hit: false },
  };
  const done = (outcome: TriageOutcome, code: string, of: string | null, text: string): TriageResult => ({
    outcome, of, code, checks,
    reasons: [[outcome === "needs_model_judgment" ? "info" : "error", code, text]],
  });

  const j = junkCode(title);
  if (j) { checks.junk = { hit: true, code: j }; return done("rejected", j, null, MSG[j]); }

  const dup = findDuplicate(title, voyages);
  if (dup) {
    checks.duplicate = { hit: true, of: dup.of, via: dup.via };
    return done("duplicate", "duplicate_of_voyage", dup.of, `${MSG.duplicate_of_voyage} (${dup.of})`);
  }

  const s = outOfScope(`${title} ${description}`);
  if (s) { checks.scope = { hit: true, code: s }; return done("rejected", s, null, MSG[s]); }

  const hint = noPdSourceHint(title, description);
  if (hint) checks.sources = { hit: true, hint: hint.hint, year: hint.year };
  const possible = findPossibleDuplicate(title, voyages);
  if (possible) checks.possible_duplicate_of = possible;

  return done("needs_model_judgment", "passed_deterministic_checks", null,
    "No deterministic rule settled this proposal; it passes to model judgment.");
}

/** What the recording RPC stores: duplicate and rejected both land as table outcome 'rejected'. needs_model_judgment is not recorded (slice 18 records its own row). */
export function recordableTriage(r: TriageResult): { outcome: "rejected"; checks: unknown; reasons: TriageReason[] } | null {
  return r.outcome === "needs_model_judgment" ? null : { outcome: "rejected", checks: r.checks, reasons: r.reasons };
}

export function triageRpcArgs(submissionId: number, r: TriageResult) {
  const rec = recordableTriage(r);
  if (!rec) return null;
  return {
    p_submission_id: submissionId,
    p_outcome: rec.outcome,
    p_checks: rec.checks,
    p_reasons: rec.reasons,
    p_triager: TRIAGER,
    p_request_id: `triage-det-${submissionId}`,
  };
}

/** The proposer-facing shape: server-authored codes and text only. */
export function publicTriage(r: TriageResult) {
  return {
    outcome: r.outcome,
    ...(r.of ? { duplicate_of: r.of } : {}),
    reasons: r.reasons,
    triaged_by: "deterministic checks (no model)",
  };
}

export function publicTriageRow(row: any) {
  const dup = row.checks?.duplicate?.hit ? String(row.checks.duplicate.of ?? "") : "";
  return {
    outcome: dup ? "duplicate" : row.outcome,
    ...(dup ? { duplicate_of: dup } : {}),
    reasons: row.reasons,
    triaged_by: row.triager?.model ? `${row.triager.agent_key} (${row.triager.model})` : "deterministic checks (no model)",
    triaged_at: row.created_at,
  };
}
