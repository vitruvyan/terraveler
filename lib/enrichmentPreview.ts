/**
 * The ready-to-publish change a stage enrichment makes (orchestration/motus/nodes/enrichment.py build_payload):
 * one empty field of one published stage, before and after. The Desk shows it so the editor publishes a change,
 * not an idea. Pure; null for any other submission.
 */
export type EnrichmentRow = { label: string; before: string; after: string; href?: string };
export type EnrichmentPreview = {
  heading: string; voyage: string; seq: number; cls: "image" | "quotation"; rows: EnrichmentRow[]; image_url: string | null;
};

const str = (v: unknown, cap = 600): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, cap) : "");
const https = (v: unknown, hosts?: string[]): string | undefined => {
  if (typeof v !== "string") return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password && (!hosts || hosts.includes(u.hostname)) ? u.toString() : undefined;
  } catch { return undefined; }
};
const MEDIA_HOSTS = ["upload.wikimedia.org", "thumb.wikimedia.org"];
const EMPTY = "(empty)";

export function enrichmentPreview(type: unknown, payload: unknown): EnrichmentPreview | null {
  if (type !== "waypoint-enrichment" || !payload || typeof payload !== "object") return null;
  const e = (payload as any).meta?.enrichment;
  if (!e || typeof e !== "object" || (e.class !== "image" && e.class !== "quotation")) return null;
  const seq = Number(e.target_seq), voyage = str(e.voyage, 80);
  if (!Number.isInteger(seq) || seq < 1 || !voyage) return null;
  const after = e.after && typeof e.after === "object" ? e.after : {};
  // Which stop: two may share a name (Cortes has "Mexico" twice), so the place is shown with its date.
  const w = Array.isArray((payload as any).waypoints) ? (payload as any).waypoints[0] : null;
  const stop: EnrichmentRow = { label: "Stop", before: "", after: [str(w?.place_historical, 200), str(w?.place_modern, 200), str(w?.arrival_date, 40)].filter(Boolean).join(" · ") || "(not recorded)" };
  stop.before = stop.after;
  if (e.class === "image") {
    const url = https(after.url, MEDIA_HOSTS);
    return {
      heading: `Ready to publish: an image for ${voyage} stage ${seq}`, voyage, seq, cls: "image",
      image_url: https(after.thumb_url, MEDIA_HOSTS) ?? url ?? null,
      rows: [
        stop,
        { label: "Image", before: EMPTY, after: str(after.caption) || str(after.url), href: url },
        { label: "Credit", before: EMPTY, after: str(after.credit) },
        { label: "Licence", before: EMPTY, after: str(after.license) },
        { label: "Date", before: EMPTY, after: str(after.date, 120) },
        { label: "Source", before: EMPTY, after: str(after.source_url), href: https(after.source_url) },
      ],
    };
  }
  return {
    heading: `Ready to publish: a quotation for ${voyage} stage ${seq}`, voyage, seq, cls: "quotation", image_url: null,
    rows: [
      stop,
      { label: "Quotation", before: EMPTY, after: str(after.reading_span, 1200) },
      { label: "Source", before: EMPTY, after: str(after.title) || str(after.source_url), href: https(after.source_url) },
    ],
  };
}
