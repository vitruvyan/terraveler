import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { deskMapsOn } from "@/lib/agentCapabilities";
import { dataApi, dataRpc, requireEditor } from "@/lib/deskAuth";
import { readMapDelivery } from "@/lib/mapDeliveries";
import { worldFaults } from "@/lib/worldPage";
import { decideAnyMap } from "@/lib/worldSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Accepting a whole map copies every picture first. */
export const maxDuration = 120;

/** What readers see of a world drawn outside our repository has changed. */
const shown = (world: string) => { for (const p of [`/world/${world}`, "/worlds", "/sitemap.xml"]) revalidatePath(p); };

/** The editor's answer to a delivered map: {verdict: accepted|changes|rejected, answers, reason}. Or, for one readers
 *  already see, {action: take-off|put-back}. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!deskMapsOn()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: "Your session has ended. Sign in to the Desk again; nothing was recorded." }, { status: 401 });
  try {
    const id = Number((await params).id);
    const said = await req.json().catch(() => null);
    if (said?.action === "take-off" || said?.action === "put-back") {
      const d = await readMapDelivery(id, dataApi);
      if (!d || !(await dataRpc("withdraw_map", { p_id: id, p_off: said.action === "take-off" }))) return NextResponse.json({ error: "This map is not one the site shows." }, { status: 409 });
      shown(d.world);
      return NextResponse.json({ ok: true });
    }
    const r = await decideAnyMap(id, said, { read: dataApi, rpc: dataRpc, faults: worldFaults, published: (w) => revalidatePath(`/world/${w}`) });
    // A map of our repository announces itself; one from its author's own goes online with this answer.
    if (r.ok && r.status === "accepted") {
      const d = await readMapDelivery(id, dataApi).catch(() => null);
      if (d && !d.tree_sha && d.kind === "whole") shown(d.world);
    }
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (e) {
    console.error("desk map decision", e);
    return NextResponse.json({ error: "The Desk could not confirm this answer. It may have been recorded: load the page again before you retry." }, { status: 500 });
  }
}
