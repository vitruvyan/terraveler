import { NextResponse } from "next/server";
import { requireEditor } from "@/lib/deskAuth";
import { readDeskRows } from "@/lib/deskQueue";
import { loadVoyageList } from "@/lib/deskPlacements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every published voyage with its ledger counts (docs/DESK_PLACEMENTS.md). Editor-only, read-only. */
export async function GET(req: Request) {
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });
  try {
    return NextResponse.json(await loadVoyageList(readDeskRows));
  } catch {
    return NextResponse.json({ error: "Could not load the voyages. Please retry." }, { status: 500 });
  }
}
