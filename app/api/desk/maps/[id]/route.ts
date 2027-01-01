import { NextResponse } from "next/server";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import { dataApi, dataRpc, requireEditor } from "@/lib/deskAuth";
import { decideMap } from "@/lib/mapDeliveries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Accepting a whole map copies every picture first. */
export const maxDuration = 120;

/** The editor's answer to a delivered map: {verdict: accepted|changes|rejected, answers, reason}. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!mapDrawingEnabled()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: "Your session has ended. Sign in to the Desk again; nothing was recorded." }, { status: 401 });
  try {
    const r = await decideMap(Number((await params).id), await req.json().catch(() => null), dataApi, dataRpc);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (e) {
    console.error("desk map decision", e);
    return NextResponse.json({ error: "The Desk could not confirm this answer. It may have been recorded: load the page again before you retry." }, { status: 500 });
  }
}
