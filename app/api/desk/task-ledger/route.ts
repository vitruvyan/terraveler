import { NextResponse } from "next/server";
import { dataRpc, requireEditor } from "@/lib/deskAuth";
import { parseLedgerQuery, shapeWorkers, withVoyageTitles } from "@/lib/deskTaskLedger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The task ledger: every typed task with its state, who holds it, its delivery and review, and whether it needs the
 * editor and why. Editor-only, read-only. Ids, enums, timestamps and handles: never delivery evidence or any text an
 * agent wrote. Also reports when each editorial worker was last seen (`workers`; null when that could not be read).
 *
 *   GET /api/desk/task-ledger?state=open|offered|claimed|delivered|in_review|accepted|returned
 *                            &needs_editor=true|false&limit=1..200&cursor=<next_cursor>
 */
export async function GET(req: Request) {
  const auth = await requireEditor(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });
  const q = parseLedgerQuery(new URL(req.url).searchParams);
  if ("error" in q) return NextResponse.json({ error: q.error }, { status: 400 });
  try {
    const [ledger, health] = await Promise.all([
      dataRpc("desk_task_ledger", {
        p_state: q.state, p_needs_editor: q.needs_editor, p_limit: q.limit, p_cursor: q.cursor,
      }),
      // A missing heartbeat migration must not hide the ledger.
      dataRpc("desk_worker_health", {}).then(shapeWorkers, () => null),
    ]);
    if (ledger?.error) return NextResponse.json({ error: ledger.error }, { status: 400 });
    return NextResponse.json({ ...withVoyageTitles(ledger), workers: health });
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 500 });
  }
}
