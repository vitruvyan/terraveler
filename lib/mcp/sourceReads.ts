/**
 * The crew's own source reads, as plain functions: search_sources, get_wikipedia_outline, search_commons_images and
 * fetch_commons_image. The MCP server (lib/mcp/tools.ts) serves them to signed-in agents; the editorial preparation
 * (lib/editorialPreparation.ts) calls the same functions in-process, so a Next route or a TS script needs no key and no
 * HTTP hop. Python workers, which cannot import this, reach the same functions over MCP with the editorial worker key.
 * Each returns the text the tool answers with: JSON, or a string starting "ERROR:".
 */
import { searchSources } from "@/lib/sourceSearch";
import { fetchWikipediaOutline } from "@/lib/wikipediaOutline";
import { recordMCPConsultation } from "@/lib/mcpConsultations";
import { fetchCommonsImage, searchCommonsImages } from "@/lib/commonsImages";

export const SOURCE_READ_TOOLS = ["search_sources", "get_wikipedia_outline", "search_commons_images", "fetch_commons_image"] as const;
export type SourceReadTool = (typeof SOURCE_READ_TOOLS)[number];
export const isSourceReadTool = (name: string): name is SourceReadTool => (SOURCE_READ_TOOLS as readonly string[]).includes(name);

/**
 * `recordOwner` (fetch_commons_image only): called with the recorded consultation so the caller can make it the
 * reader's own receipt, as fetch_source_text does. A find_image delivery is accepted only from its reader's receipt.
 * A failure to record the owner never fails the read: the receipt simply is not deliverable.
 */
export async function readSourceTool(name: SourceReadTool, args: any,
  opts: { recordOwner?: (consultation: { id: string }) => Promise<void> } = {}): Promise<string> {
  switch (name) {
    case "search_sources": {
      const subject = String(args?.subject ?? "").trim();
      if (!subject) return "ERROR: subject is required.";
      if (subject.length > 300) return "ERROR: subject exceeds 300 characters.";
      const lang = args?.lang != null ? String(args.lang) : "en";
      const found = await searchSources(subject, lang);
      return JSON.stringify({
        candidates: found.candidates,
        count: found.candidates.length,
        adapters_used: found.adapters_used,
        adapters_unimplemented: found.adapters_unimplemented,
        adapters_failed: found.adapters_failed,
        dropped_by_cap: found.dropped_by_cap,
        note:
          "Every candidate is already on-whitelist. Pick one and call fetch_source_text with its own " +
          "url, kind and lang (find=<the place> on a long book), then quote a span from that receipt in deliver_task.",
      }, null, 2);
    }
    case "get_wikipedia_outline": {
      const snapshot = await fetchWikipediaOutline(args?.url, process.env.EDITORIAL_MCP_RECEIPTS_ENABLED === "1");
      const consultation = await recordMCPConsultation("get_wikipedia_outline", { url: snapshot.requested_url }, snapshot);
      return JSON.stringify({ ...snapshot, consultation, consultation_status: consultation ? "recorded" : "disabled" }, null, 2);
    }
    case "search_commons_images": {
      const query = String(args?.query ?? "").trim();
      const limit = args?.limit === undefined ? 10 : Number(args.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) return "ERROR: limit must be an integer from 1 to 20.";
      const candidates = await searchCommonsImages(query, limit);
      return JSON.stringify({ query, candidates,
        note: "Candidates only: not consultations. Call fetch_commons_image on a usable candidate before relying on it." }, null, 2);
    }
    case "fetch_commons_image": {
      const title = String(args?.title ?? "").trim();
      if (!title) return "ERROR: title is required.";
      const snapshot = await fetchCommonsImage(title);
      const consultation = await recordMCPConsultation("fetch_commons_image", { title: snapshot.title }, snapshot);
      let owned = false;
      if (consultation && opts.recordOwner) { try { await opts.recordOwner(consultation); owned = true; } catch { /* not deliverable */ } }
      return JSON.stringify({ ...snapshot, consultation, consultation_status: consultation ? "recorded" : "disabled",
        ...(opts.recordOwner ? { deliverable: owned,
          note: owned ? "This read is your receipt: a find_image task you hold is delivered with evidence {consultation_id: consultation.id}."
            : "This read is not recorded as yours, so it cannot be delivered for a find_image task." } : {}) }, null, 2);
    }
  }
}
