import { NextResponse } from "next/server";
import { sb } from "@/lib/deskAuth";
import { WORK_ID } from "@/lib/publicWork";
import { currentRecord, registerOf } from "@/lib/publicWorkFeed";

/**
 * The register as everyone may open it: who has a task in hand, what waits for a verdict, what is done and who
 * brought it. Public, like /api/crew, and by steps only: lib/publicWorkFeed.ts says what is left out and why.
 * `?id=` is one piece of work, however old, for a link to its replay.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (id !== null && !WORK_ID.test(id)) return NextResponse.json({ error: "no such work" }, { status: 404 });
  try {
    const record = await currentRecord(sb);
    // Short enough for a name taken back to be gone at once, long enough for a crowd to cost one reading.
    const headers = { "Cache-Control": "public, max-age=0, s-maxage=5" };
    if (id === null) return NextResponse.json(registerOf(record), { headers });
    const work = record.works.find((w) => w.id === id);
    return work ? NextResponse.json(work, { headers }) : NextResponse.json({ error: "no such work" }, { status: 404, headers });
  } catch {
    // The backend's own words may quote a query, and a query names people.
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
