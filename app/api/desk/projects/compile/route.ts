import { NextResponse } from "next/server";
import { requireEditor } from "@/lib/deskAuth";
import { compileDossierSubmission, parseDossierRequest } from "@/lib/dossierSubmission";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
export async function POST(req: Request) {
 const auth = await requireEditor(req);
 if (!auth.ok) return reply({ error: auth.error }, 401);
 const origin = req.headers.get("origin");
 if (origin && origin !== new URL(req.url).origin) return reply({ error: "invalid-origin" }, 403);
 if (Number(req.headers.get("content-length")) > 8192) return reply({ error: "request-too-large" }, 413);
 const text = await req.text();
 if (Buffer.byteLength(text, "utf8") > 8192) return reply({ error: "request-too-large" }, 413);
 let body: unknown;
 try { body = JSON.parse(text); } catch { return reply({ error: "invalid-json" }, 400); }
 const input = parseDossierRequest(body);
 if (!input) return reply({ error: "invalid-dossier-compile" }, 400);
 try {
  const out = await compileDossierSubmission(input);
  if (!out.ok) return reply({ error: out.error, code: out.code, report: out.report ?? null }, out.http);
  return reply({ status: out.status, report: out.report, submission_id: out.submission_id ?? null, ...(out.tasks ? { tasks: out.tasks } : {}), ...(out.warning ? { warning: out.warning } : {}) });
 } catch { return reply({ error: "The dossier could not be read or compiled. Retry; nothing was created unless a submission id was returned.", code: "dossier-compile-unavailable" }, 502); }
}
