import { NextResponse } from "next/server";
import { getUser, readCookie, readRefreshCookie, sb } from "@/lib/deskAuth";
import { momentOf, tell, type OwnCrewAnswer } from "@/lib/ownCrew";
import { agentsOf, trailFor } from "@/lib/ownCrewFeed";

/**
 * What the caller's own agent has done, as lines for the scene.
 *
 * /api/crew is public and says what the whole crew did. This one is private: it
 * answers a signed-in person about an agent they answer for, and nobody else
 * about anything. `?agent=` chooses among several; one that is not theirs is
 * treated as if it had not been asked for, so the answer never says whether it
 * exists.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const answer = (body: OwnCrewAnswer) =>
  NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  try {
    const token = readCookie(req);
    // An identity provider in trouble is not a reader who signed out: the page would try to renew a good session, and lose it.
    const user = token ? await getUser(token, true) : null;
    // A route that is polled does not renew sessions: GET /api/desk/me does, and the page asks it once.
    if (!user) return answer({ signed_in: false, renew: readRefreshCookie(req) !== null });
    const agents = await agentsOf(sb, user.sub);
    if (!agents.length) return answer({ signed_in: true, agent: null, agents: [] });
    const asked = new URL(req.url).searchParams.get("agent");
    const agent = agents.find((a) => a.id === asked) ?? agents[0];
    const trail = await trailFor(sb, agent);
    return answer({
      signed_in: true,
      agent: agent.id,
      agents: agents.map(({ id, name }) => ({ id, name })),
      moment: momentOf(trail),
      lines: tell(trail.deeds),
    });
  } catch {
    // The backend's own words may quote a query, and a query names people.
    return NextResponse.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
