/**
 * The fetch_source_text read, shared (docs/AGENT_TASK_QUEUE.md section 5). app/api/mcp/route.ts serves it to
 * external agents; lib/crewReviewRunner.ts (scripts/crew_review.ts) performs it for the crew reviewer so that
 * its receipt is made by exactly the same code path: fetch -> snapshot -> recordMCPConsultation -> owner row.
 *
 * Nothing here authenticates: the caller decides who the reader is and hands in `recordOwner`.
 */
import { taskDeliveryEnabled } from "./agentCapabilities";
import { recordMCPConsultation, type MCPConsultationReceipt } from "./mcpConsultations";
import { fetchSourceText, isMissingPageText } from "./sourceSearch";

export type SourceTextSnapshot = {
  url: string; kind: string; lang: string | null; text: string; truncated: boolean; total_length: number; note: string;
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
};

export async function readSourceText(args: any, deps: SourceTextDeps = {}): Promise<SourceTextRead> {
  const url = String(args?.url ?? "").trim();
  const kind = String(args?.kind ?? "").trim();
  if (!url) return { ok: false, error: "url is required." };
  if (!kind) return { ok: false, error: "kind is required." };
  const lang = args?.lang != null ? String(args.lang) : undefined;
  const fetched = await fetchSourceText(url, kind, lang, process.env.EDITORIAL_MCP_RECEIPTS_ENABLED === "1", process.env.ITEM_RECEIPTS_ENABLED === "1");
  if (isMissingPageText(fetched))
    return {
      ok: false, missing: true,
      body: {
        found: false, error: "not_found", url, kind, lang: lang ?? null,
        consultation: null, consultation_status: "not_recorded",
        note: "No text was found at this URL: the page does not exist or is empty. Nothing was recorded. Check the URL, or use search_sources to find the correct page.",
      },
    };
  const snapshot: SourceTextSnapshot = {
    url: fetched.fetched_url ?? url, kind, lang: lang ?? null,
    text: fetched.text,
    truncated: fetched.truncated,
    total_length: fetched.total_length,
    note: fetched.truncated
      ? `Truncated to ${fetched.text.length} of ${fetched.total_length} characters — this is NOT the full text.`
      : "Full text. This tool does not verify your citations against it — the Curator does, at submit_draft review.",
  };
  const consultation = deps.record === false ? null
    : await recordMCPConsultation("fetch_source_text", { url, kind, lang: lang ?? null }, snapshot);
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
