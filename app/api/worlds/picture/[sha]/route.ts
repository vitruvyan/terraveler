import { dataRpc } from "@/lib/deskAuth";
import { deskMapsOn } from "@/lib/agentCapabilities";

export const runtime = "nodejs";

/** One picture of a map readers see or saw. The address is the picture's own hash, so
 *  it never changes; kept a day and no longer, because a map can be taken off the site. */
export async function GET(_req: Request, { params }: { params: Promise<{ sha: string }> }) {
  const no = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  const { sha } = await params;
  if (!deskMapsOn() || !/^[0-9a-f]{64}$/.test(sha)) return no(404);
  try {
    const base64 = await dataRpc("world_picture", { p_sha256: sha });
    if (typeof base64 !== "string") return no(404);
    return new Response(Buffer.from(base64, "base64"), { headers: { "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=86400, s-maxage=86400" } });
  } catch { return no(502); }
}
