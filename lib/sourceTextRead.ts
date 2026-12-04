/**
 * The fetch_source_text read, shared (docs/AGENT_TASK_QUEUE.md section 5). app/api/mcp/route.ts serves it to
 * external agents; lib/crewReviewRunner.ts (scripts/crew_review.ts) performs it for the crew reviewer so that
 * its receipt is made by exactly the same code path: fetch -> snapshot -> recordMCPConsultation -> owner row.
 *
 * Nothing here authenticates: the caller decides who the reader is and hands in `recordOwner`.
 */
import { taskDeliveryEnabled } from "./agentCapabilities";
import { recordMCPConsultation, type MCPConsultationReceipt } from "./mcpConsultations";
import { createHash } from "node:crypto";
import { fetchSourceText, isMissingPageText } from "./sourceSearch";
import {
  FIND_MAX, FIND_MIN, findWindows, joinWindows, pageChunk, WINDOW_GAP_MARKER, type TextWindow,
} from "./sourceTextWindows";

export type SourceTextSnapshot = {
  url: string; kind: string; lang: string | null; text: string; truncated: boolean; total_length: number; note: string;
  /** Present only in the find / offset modes (lib/sourceTextWindows.ts). `text` is then exactly what was returned. */
  mode?: "find" | "offset";
  find?: string;
  /** offset: the offset asked for; source_offset is where the chunk really starts (a surrogate pair is never cut). */
  offset?: number;
  source_offset?: number;
  next_offset?: number | null;
  windows?: TextWindow[];
  matched_forms?: Array<{ form: string; count: number }>;
  total_matches?: number;
  windows_omitted?: boolean;
  full_text_sha256?: string;
};

export type SourceTextRead =
  | { ok: false; error: string }
  | { ok: false; missing: true; body: Record<string, unknown> }
  | { ok: true; snapshot: SourceTextSnapshot; consultation: MCPConsultationReceipt | null; body: Record<string, unknown> };

export type SourceTextDeps = {
  /** False reads without recording a consultation (a dry run). Default true: the MCP route always records. */
  record?: boolean;
  /**
   * Whose receipt this is. Called only with a recorded consultation, only when task delivery is enabled, and
   * never allowed to fail the read: an unauthenticated fetch simply owns nothing.
   */
  recordOwner?: (consultation: MCPConsultationReceipt) => Promise<void>;
  /** Test seams: the network fetch and the receipt write. */
  fetchText?: typeof fetchSourceText;
  recordConsultation?: typeof recordMCPConsultation;
};

/** find / offset from the raw tool arguments: at most one, validated. Null/undefined mean absent. */
export function parseReadMode(args: any): { find?: string; offset?: number } | { error: string } {
  const hasFind = args?.find !== undefined && args.find !== null;
  const hasOffset = args?.offset !== undefined && args.offset !== null;
  if (hasFind && hasOffset) return { error: "find and offset are mutually exclusive: use find to locate a place, then offset to read around it." };
  if (hasFind) {
    if (typeof args.find !== "string") return { error: `find must be a string of ${FIND_MIN} to ${FIND_MAX} characters.` };
    const find = args.find.trim();
    const points = [...find].length;   // code points, as SQL length() counts them
    if (points < FIND_MIN || points > FIND_MAX) return { error: `find must be ${FIND_MIN} to ${FIND_MAX} characters.` };
    return { find };
  }
  if (hasOffset) {
    if (typeof args.offset !== "number" || !Number.isSafeInteger(args.offset) || args.offset < 0)
      return { error: "offset must be a non-negative integer (a character position in the full text)." };
    return { offset: args.offset };
  }
  return {};
}

export async function readSourceText(args: any, deps: SourceTextDeps = {}): Promise<SourceTextRead> {
  const url = String(args?.url ?? "").trim();
  const kind = String(args?.kind ?? "").trim();
  if (!url) return { ok: false, error: "url is required." };
  if (!kind) return { ok: false, error: "kind is required." };
  const lang = args?.lang != null ? String(args.lang) : undefined;
  const mode = parseReadMode(args);
  if ("error" in mode) return { ok: false, error: mode.error };
  const partial = mode.find !== undefined || mode.offset !== undefined;
  const fetched = await (deps.fetchText ?? fetchSourceText)(
    url, kind, lang, process.env.EDITORIAL_MCP_RECEIPTS_ENABLED === "1", process.env.ITEM_RECEIPTS_ENABLED === "1", undefined, { full: partial });
  if (isMissingPageText(fetched))
    return {
      ok: false, missing: true,
      body: {
        found: false, error: "not_found", url, kind, lang: lang ?? null,
        consultation: null, consultation_status: "not_recorded",
        note: "No text was found at this URL: the page does not exist or is empty. Nothing was recorded. Check the URL, or use search_sources to find the correct page.",
      },
    };
  const base = { url: fetched.fetched_url ?? url, kind, lang: lang ?? null };
  let snapshot: SourceTextSnapshot;
  if (!partial) {
    snapshot = {
      ...base,
      text: fetched.text,
      truncated: fetched.truncated,
      total_length: fetched.total_length,
      note: fetched.truncated
        ? `Truncated to ${fetched.text.length} of ${fetched.total_length} characters — this is NOT the full text. For a long source use find (a place name) and then offset.`
        : "Full text. This tool does not verify your citations against it — the crew's review does, after deliver_task.",
    };
  } else {
    const full = fetched.text, sha = createHash("sha256").update(full, "utf8").digest("hex");
    if (mode.find !== undefined) {
      const found = findWindows(full, mode.find);
      if (!found.windows.length)
        return {
          ok: false, missing: true,
          body: {
            found: false, error: "no_match", url: base.url, kind, lang: lang ?? null, mode: "find", find: mode.find,
            total_matches: 0, total_length: full.length, full_text_sha256: sha,
            consultation: null, consultation_status: "not_recorded",
            note: "The text does not contain that string (case-insensitive; each s also matches the long-s forms f and ſ). Nothing was recorded. Try another spelling or a shorter distinctive part of the name.",
          },
        };
      const joined = joinWindows(found.windows);
      snapshot = {
        ...base, mode: "find", find: mode.find,
        text: joined.text, windows: joined.windows, matched_forms: found.matched_forms,
        total_matches: found.total_matches, windows_omitted: found.windows_omitted,
        truncated: true, total_length: full.length, full_text_sha256: sha,
        note: `${found.windows.length} window(s) of the text around ${found.total_matches} match(es), joined in text by "${WINDOW_GAP_MARKER}"` +
          `${found.windows_omitted ? " (more matches were not returned: make find more specific)" : ""}. ` +
          "NOT the full text. Each window's position in the full text is windows[].source_offset; pass offset to read around one. Cite only inside a single window.",
      };
    } else {
      const chunk = pageChunk(full, mode.offset!);
      if (!chunk)
        return { ok: false, error: `offset ${mode.offset} is at or past the end of the text (total_length ${full.length}).` };
      snapshot = {
        ...base, mode: "offset", offset: mode.offset!, source_offset: chunk.source_offset, next_offset: chunk.next_offset,
        text: chunk.text, truncated: chunk.source_offset > 0 || chunk.next_offset !== null,
        total_length: full.length, full_text_sha256: sha,
        note: `Characters ${chunk.source_offset} to ${chunk.source_offset + chunk.text.length} of ${full.length}` +
          `${chunk.next_offset !== null ? `; continue with offset=${chunk.next_offset}` : "; this is the end of the text"}. NOT the full text.`,
      };
    }
  }
  // The receipt records exactly the snapshot returned, with the find/offset it was asked for.
  const consultation = deps.record === false ? null
    : await (deps.recordConsultation ?? recordMCPConsultation)("fetch_source_text", {
        url, kind, lang: lang ?? null,
        ...(mode.find !== undefined ? { find: mode.find } : {}),
        ...(mode.offset !== undefined ? { offset: mode.offset } : {}),
      }, snapshot);
  // Best effort and never a reason to fail the read.
  if (consultation && taskDeliveryEnabled() && deps.recordOwner) {
    try { await deps.recordOwner(consultation); }
    catch (e: any) { console.error("fetch_source_text: owner not recorded:", String(e?.message || e)); }
  }
  return {
    ok: true, snapshot, consultation,
    body: { ...snapshot, consultation, consultation_status: consultation ? "recorded" : "disabled" },
  };
}
