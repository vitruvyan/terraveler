import { NextResponse } from "next/server";
import { requireEditor } from "@/lib/deskAuth";
import { readDeskRows } from "@/lib/deskQueue";
import { loadNewVoyageIdeas } from "@/lib/deskPlacements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Ideas for voyages not yet in the atlas, with duplicates stacked (docs/DESK_PLACEMENTS.md). Editor-only, read-only. */
export async function GET(req: Request) {
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });
  try {
    return NextResponse.json(await loadNewVoyageIdeas(readDeskRows));
  } catch {
    return NextResponse.json({ error: "Could not load the new voyage ideas. Please retry." }, { status: 500 });
  }
}
