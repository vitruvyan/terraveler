import { dataRpc } from "@/lib/deskAuth";
import { archiveTextRef, itemRetentionAllowed, nasaRetentionAllowed, ntrsRetentionAllowed, sourceTextRetentionAllowed } from "@/lib/sourceSearch";
import { ACCEPTED_LICENCE_CLASSES } from "@/lib/commonsImages";
export type MCPConsultationReceipt = { id: string; response_sha256: string; arguments_sha256: string; created_at: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Trusted MCP dispatcher only: source bytes and hashes are never accepted from a public receipt-write API. */
export async function recordMCPConsultation(
  tool: "get_wikipedia_outline" | "fetch_source_text" | "fetch_commons_image", args: Record<string, unknown>, response: Record<string, unknown>,
  env: Record<string, string | undefined> = process.env, rpc = dataRpc, mayRetain = sourceTextRetentionAllowed,
): Promise<MCPConsultationReceipt | null> {
  if (env.EDITORIAL_MCP_RECEIPTS_ENABLED !== "1") return null;
  if (tool === "fetch_commons_image") {
    // Commons has mixed licensing: the authority is this file's own verified
    // licence and upload host, never a domain-level retention decision.
    const licence = response.licence as Record<string, unknown> | undefined;
    const upload = (value: unknown) => { try { const u = new URL(String(value)); return u.protocol === "https:" && u.hostname === "upload.wikimedia.org"; } catch { return false; } };
    if (response.kind !== "commons-image" || !licence || licence.usable !== true ||
        !ACCEPTED_LICENCE_CLASSES.includes(licence.class as never) || !upload(response.image_url))
      throw Error("This Commons file has no accepted per-file licence verification and cannot be recorded.");
  } else {
    const url = tool === "get_wikipedia_outline" ? response.requested_url : response.url;
    // Slice 3b: an archive.org item's own OCR text, on a standing per-item clearance re-read now.
    const itemRef = tool === "fetch_source_text" && env.ITEM_RECEIPTS_ENABLED === "1" && response.kind === "archive" && typeof url === "string" ? archiveTextRef(url) : null;
    // NTRS: per-record rights, checked by the very fetch that produced this text (lib/sourceSearch.ts::fetchNtrsCitation).
    const ntrsOk = tool === "fetch_source_text" && response.kind === "ntrs" && typeof url === "string" && await ntrsRetentionAllowed(url);
    // A NASA web page: per-page rights, likewise checked by the fetch that produced this text (fetchNasaPage).
    const nasaOk = tool === "fetch_source_text" && response.kind === "nasa" && typeof url === "string" && await nasaRetentionAllowed(url);
    if (typeof url !== "string" || !(ntrsOk || nasaOk || await mayRetain(url) || (itemRef !== null && url === itemRef.text_url && await itemRetentionAllowed(url, itemRef.identifier, rpc))))
      throw Error("This source is not authorized for raw-text receipt storage. Per-item verification or link-only handling is required.");
    // The receipt RPC requires arguments.url to equal the snapshot url. An archive.org details page is read
    // as that item's own OCR text file, so the receipt records the file actually read — only when the
    // requested url names exactly that file of exactly that item.
    if (itemRef !== null && url === itemRef.text_url && args.url !== url && archiveTextRef(String(args.url))?.text_url === url)
      args = { ...args, url };
  }
  const responseText = JSON.stringify(response);
  if (Buffer.byteLength(responseText, "utf8") > 1048576) throw Error("MCP consultation snapshot exceeds the storage limit.");
  try {
    const value = await rpc("editorial_record_mcp_consultation", { p_tool: tool, p_arguments: args, p_response_text: responseText });
    if (!value || typeof value.id !== "string" || !UUID.test(value.id) ||
        !/^[0-9a-f]{64}$/.test(value.response_sha256 ?? "") || !/^[0-9a-f]{64}$/.test(value.arguments_sha256 ?? "") ||
        typeof value.created_at !== "string" || !Number.isFinite(Date.parse(value.created_at))) throw Error("Invalid receipt");
    return { id: value.id, response_sha256: value.response_sha256, arguments_sha256: value.arguments_sha256, created_at: value.created_at };
  } catch {
    throw Error("The MCP consultation could not be recorded. Retry after checking the receipt service.");
  }
}
