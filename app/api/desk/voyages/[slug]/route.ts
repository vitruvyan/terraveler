import { NextResponse } from "next/server";
import { requireEditor } from "@/lib/deskAuth";
import { readDeskRows } from "@/lib/deskQueue";
import { loadVoyageDetail } from "@/lib/deskPlacements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One voyage as a ship's log (docs/DESK_PLACEMENTS.md): stages with what is online, placements with their derived
 * step, open tasks with their holder, ready drafts and margin ideas. Editor-only, read-only.
 */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });
  const { slug } = await ctx.params;
  if (!/^[a-z0-9][a-z0-9-]{0,98}$/.test(String(slug))) return NextResponse.json({ error: "invalid voyage slug" }, { status: 400 });
  try {
    const voyage = await loadVoyageDetail(readDeskRows, slug);
    if (!voyage) return NextResponse.json({ error: "no such voyage" }, { status: 404 });
    return NextResponse.json(voyage);
  } catch {
    return NextResponse.json({ error: "Could not load the voyage. Please retry." }, { status: 500 });
  }
}
