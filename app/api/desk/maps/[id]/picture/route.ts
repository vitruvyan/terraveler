import { deskMapsOn } from "@/lib/agentCapabilities";
import { dataApi, requireEditor } from "@/lib/deskAuth";
import { readMapDelivery } from "@/lib/mapDeliveries";
import { readMapPicture } from "@/lib/mapDelivery";
import { worldsFetch } from "@/lib/worldRepo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One picture of a delivered map, for the editor's eyes: read from the commit on record and served only if its hash is
 * the recorded one. The browser never contacts the author's host, so nobody learns who is looking.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const no = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  if (!deskMapsOn()) return no(404);
  if (!(await requireEditor(req)).ok) return no(401);
  try {
    const d = await readMapDelivery(Number((await params).id), dataApi);
    const file = d?.files.find((f) => f.path === new URL(req.url).searchParams.get("file"));
    if (!d || !file) return no(404);
    const bytes = await readMapPicture({ repo: d.repo, commit: d.commit_sha, path: d.folder }, file, d.tree_sha ? worldsFetch() : fetch);
    if (!bytes) return no(502);
    return new Response(bytes as BodyInit, { headers: { "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400, immutable" } });
  } catch { return no(502); }
}
