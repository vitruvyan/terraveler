import { revalidatePath } from "next/cache";
import { NextResponse, after } from "next/server";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { signedByGithub, worldsLinked, worldsRepo } from "@/lib/worldRepo";
import { syncWorlds } from "@/lib/worldSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GitHub's signal that the worlds repository moved. The message only says "look again": what happened is read from
 * GitHub with our own key, so nothing in the message is trusted beyond its signature.
 */
export async function POST(req: Request) {
  if (!worldsLinked()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const body = await req.text();
  if (!signedByGithub(body, req.headers.get("x-hub-signature-256"))) return NextResponse.json({ error: "unsigned" }, { status: 401 });
  let m: any; try { m = JSON.parse(body); } catch { return NextResponse.json({ error: "Set the webhook's content type to application/json." }, { status: 400 }); }
  const event = req.headers.get("x-github-event");
  if (String(m?.repository?.full_name).toLowerCase() !== worldsRepo().toLowerCase()) return NextResponse.json({ error: "another repository" }, { status: 400 });
  // A first "ping" reads everything too: it is how the link proves that it works.
  if (event !== "ping" && event !== "pull_request" && !(event === "push" && m.ref === "refs/heads/main")) return NextResponse.json({ ok: true, ignored: true });
  after(() => syncWorlds({ read: dataApi, rpc: dataRpc, published: (w) => revalidatePath(`/world/${w}`) }).catch((e) => console.error("worlds webhook", e)));
  return NextResponse.json({ ok: true }, { status: 202 });
}
