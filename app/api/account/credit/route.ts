import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { NO_CREDIT, readCredit } from "@/lib/credits";
import { dataRpc, getUser, readCookie, sb } from "@/lib/deskAuth";
import { ensureHumanContributor } from "@/lib/humanContributor";
import { forgetRecord } from "@/lib/publicWorkFeed";

/** How the signed-in person is credited: read it, or change it. Nobody else's can be named here. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
/** Before supabase/contributor_credits.sql is applied PostgREST does not know the table or the function. Any other
 *  trouble is trouble: whoever takes a name back must not hear that nobody is named. */
const refused = (error: unknown) => /PGRST20[25]|42P01|42883/.test(String(error))
  ? answer({ error: CLOSED, closed: true }, 503)
  : answer({ error: "The register does not answer just now, and nothing was changed. Try again, please." }, 503);
const CLOSED = "Credits are not open yet. Until they are, nobody is named.";

export async function GET(req: Request) {
  const token = readCookie(req);
  const user = token ? await getUser(token) : null;
  if (!user) return answer({ error: "Sign in first." }, 401);
  try {
    const principal = (await sb("GET", `human_principals?auth_sub=eq.${encodeURIComponent(user.sub)}&select=id`))?.[0];
    const row = principal && (await sb("GET", `contributor_credits?human_principal_id=eq.${Number(principal.id)}&select=kind,words,withheld`))?.[0];
    return answer(row ? { kind: row.kind, words: row.words, withheld: row.withheld === true } : { ...NO_CREDIT, withheld: false });
  } catch (error) {
    return refused(error);
  }
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) return answer({ error: "invalid-origin" }, 403);
  const token = readCookie(req);
  const user = token ? await getUser(token) : null;
  if (!user) return answer({ error: "Sign in first." }, 401);
  const body = await req.json().catch(() => null);
  const credit = readCredit(body?.kind, body?.words);
  if ("error" in credit) return answer(credit, 400);
  try {
    const { humanPrincipalId } = await ensureHumanContributor(user);
    await dataRpc("set_contributor_credit", { p_human_principal_id: humanPrincipalId, p_kind: credit.kind, p_words: credit.words });
  } catch (error) {
    return refused(error);
  }
  forgetRecord();
  // Every page that shows the signature: a name taken back must not wait for the next reader.
  for (const page of ["log", "attribution"]) revalidatePath(`/voyage/[slug]/${page}`, "page");
  return answer({ ...credit });
}
