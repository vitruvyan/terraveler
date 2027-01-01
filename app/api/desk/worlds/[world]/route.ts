import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { dataApi, dataRpc, requireEditor } from "@/lib/deskAuth";
import { worldFaults } from "@/lib/worldPage";
import { LINKED_WORLDS, worldsLinked } from "@/lib/worldRepo";
import { PATIENCE_S, putBack, syncWorld } from "@/lib/worldSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** {action: "sync"} reads the repository again; {action: "put-back", delivery} returns readers to an earlier accepted map. */
export async function POST(req: Request, { params }: { params: Promise<{ world: string }> }) {
  const { world } = await params;
  if (!worldsLinked() || !LINKED_WORLDS.includes(world)) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!(await requireEditor(req)).ok) return NextResponse.json({ error: "Your session has ended. Sign in to the Desk again; nothing was done." }, { status: 401 });
  const tools = { read: dataApi, rpc: dataRpc, faults: worldFaults, published: (w: string) => revalidatePath(`/world/${w}`) };
  try {
    const m = await req.json().catch(() => null);
    if (m?.action === "sync") { await syncWorld(world, tools, PATIENCE_S); return NextResponse.json({ ok: true }); }
    if (m?.action !== "put-back") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    const r = await putBack(world, Number(m.delivery), tools);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (e) {
    console.error("desk world", e);
    return NextResponse.json({ error: "The Desk could not finish. Load the page again to see where things stand." }, { status: 500 });
  }
}
