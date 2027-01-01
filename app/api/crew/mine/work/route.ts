import { NextResponse } from "next/server";
import { getUser, readCookie, sb } from "@/lib/deskAuth";
import { aboutTask, tell } from "@/lib/ownCrew";
import { agentsOf, claimsOf, trailFor } from "@/lib/ownCrewFeed";
import { WORK_ID } from "@/lib/publicWork";

/**
 * Which pieces of work on the public register are by the caller's own agents, and one of them in full.
 *
 * Private, as /api/crew/mine is: `{ mine }` lists the caller's own claims, and `?id=` answers with the lines of one
 * of them, searches and readings included. For work that is not theirs it answers what it answers for work that
 * does not exist.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  try {
    const token = readCookie(req);
    const user = token ? await getUser(token, true) : null;
    if (!user) return answer({ mine: [] });
    const claims = (await Promise.all((await agentsOf(sb, user.sub)).map(async (agent) =>
      (await claimsOf(sb, agent)).map((c) => ({ agent, task: c.task, at: c.at, id: `${c.task}-c${c.id}` }))))).flat();
    const id = new URL(req.url).searchParams.get("id");
    if (id === null) return answer({ mine: claims.map((c) => c.id) });
    const claim = WORK_ID.test(id) ? claims.find((c) => c.id === id) : undefined;
    if (!claim) return answer({ lines: null });
    // The same task may have been taken more than once: this piece of work ends where the next begins.
    const next = claims.filter((c) => c.task === claim.task && c.agent === claim.agent && Date.parse(c.at) > Date.parse(claim.at))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
    const { deeds } = aboutTask(await trailFor(sb, claim.agent, Date.now(), claim.task), claim.task);
    return answer({
      lines: tell(deeds.filter((d) => Date.parse(d.at) >= Date.parse(claim.at) && (!next || Date.parse(d.at) < Date.parse(next.at)))),
    });
  } catch {
    return answer({ error: "unavailable" }, 503);
  }
}
