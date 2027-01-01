import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { deskMapsOn } from "@/lib/agentCapabilities";
import { dataApi, dataRpc, requireEditor } from "@/lib/deskAuth";
import { worldFaults } from "@/lib/worldPage";
import { decideAnyMap } from "@/lib/worldSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Accepting a whole map copies every picture first. */
export const maxDuration = 120;

/** The editor's answer to a delivered map: {verdict: accepted|changes|rejected, answers, reason}. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!deskMapsOn()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: "Your session has ended. Sign in to the Desk again; nothing was recorded." }, { status: 401 });
  try {
    const r = await decideAnyMap(Number((await params).id), await req.json().catch(() => null), { read: dataApi, rpc: dataRpc, faults: worldFaults, published: (w) => revalidatePath(`/world/${w}`) });
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (e) {
    console.error("desk map decision", e);
    return NextResponse.json({ error: "The Desk could not confirm this answer. It may have been recorded: load the page again before you retry." }, { status: 500 });
  }
}
