import { NextResponse } from "next/server";
import { voyageDraftingEnabled } from "@/lib/agentCapabilities";
import { dataApi } from "@/lib/deskAuth";
import { readPageStates } from "@/lib/worldPageStates";
import { worldBySlug } from "@/lib/worlds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Where the unwritten pages of a painted world stand. `drafting` false: nobody can take one, and the page says so by saying nothing. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!worldBySlug(slug)) return NextResponse.json({ error: "not-found" }, { status: 404 });
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": status === 200 ? "public, max-age=0, s-maxage=30" : "no-store" } });
  if (!voyageDraftingEnabled()) return reply({ drafting: false, figures: {} });
  try { return reply({ drafting: true, figures: await readPageStates(dataApi, slug) }); }
  catch { return reply({ error: "states-unavailable" }, 503); }
}
