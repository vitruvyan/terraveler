import { NextResponse } from "next/server";
import { requireEditor } from "@/lib/deskAuth";
import { resolveVerdict } from "@/lib/deskVerdict";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { placeIdea, withdrawPlacement } from "@/lib/deskPlacements";
import { CARTA_VERSION } from "@/lib/carta";
import { maybeRecalcRankForContributor } from "@/lib/rankPromotion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });
  const { submission_id, verdict, note, override, field, mode } = await req.json().catch(() => ({}));
  if (!submission_id || !["approve", "reject", "changes", "place", "withdraw"].includes(String(verdict))) {
    return NextResponse.json({ error: "submission_id and verdict (approve|reject|changes|place|withdraw) required" }, { status: 400 });
  }
  // "Place it here" (docs/DESK_PLACEMENTS.md): approves a stage-bound idea and puts it in its slot in one transaction.
  // A refusal (slot_filled, ...) changes nothing; the reason is machine-readable for the Desk.
  if (verdict === "place" || verdict === "withdraw") {
    try {
      const id = Number(submission_id);
      const r = verdict === "place"
        ? await placeIdea({ read: (path) => dataApi("GET", path).then((x) => (Array.isArray(x) ? x : [])), rpc: dataRpc }, id, { field, mode, carta: CARTA_VERSION })
        : await withdrawPlacement(dataRpc, id, note, CARTA_VERSION);
      if (!r.ok) return NextResponse.json({ error: r.reason, reason: r.reason, submission_id: id }, { status: r.status });
      // A verdict is a trigger point for the proposer's rank, exactly as an approval from resolveVerdict.
      if (verdict === "place" && r.placement?.previous_status && r.placement.previous_status !== "approved" && r.contributor_id) {
        await maybeRecalcRankForContributor(r.contributor_id);
      }
      return NextResponse.json({ ok: true, placement: r.placement });
    } catch (e: any) {
      return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
    }
  }
  try {
    const id = Number(submission_id);
    const result = await resolveVerdict(id, String(verdict), { note, override });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, submission_id: id, reviews: result.reviews, refutations: result.refutations },
        { status: result.status },
      );
    }
    return NextResponse.json({ ok: true, submission: result.submission });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
