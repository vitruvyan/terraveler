import { NextResponse } from "next/server";
import { CARTA_VERSION } from "@/lib/carta";
import { DuplicateSubmissionError } from "@/lib/contentFingerprint";
import { dataApi, rpc } from "@/lib/deskAuth";
import { signedInHuman } from "@/lib/humanContributor";
import { recordIdea } from "@/lib/recordIdea";
import { readsHost } from "@/lib/sourceShelf";
import { readShelves } from "@/lib/sourceShelfRead";
import { addressOf, missingIn, noteOf, readSuggestion, reasonOf } from "@/lib/sourceSuggestion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** New archives one person may have waiting: each one alerts the editor. */
const MOST_WAITING = 10;

/** A person suggests a source. lib/sourceSuggestion.ts says where each kind of suggestion goes. */
export async function POST(req: Request) {
  try {
    const contributor = await signedInHuman(req);
    if (!contributor) return NextResponse.json({ error: "Sign in to suggest a source." }, { status: 401 });
    if (contributor.status !== "active") return NextResponse.json({ error: "This contributor is suspended." }, { status: 403 });

    const suggestion = readSuggestion(await req.json().catch(() => ({})));
    const missing = missingIn(suggestion);
    if (missing) return NextResponse.json({ error: missing }, { status: 400 });

    const address = addressOf(suggestion.where);
    if (address && !(await alreadyKnown(address))) {
      const waiting = await dataApi("GET", `source_proposals?status=eq.submitted&proposed_by_actor_type=eq.human&proposed_by_actor_id=eq.${contributor.id}&select=id&limit=${MOST_WAITING}`);
      if (waiting?.length >= MOST_WAITING)
        return NextResponse.json({ error: `You have ${MOST_WAITING} archives waiting for the editor. Send more when some are answered.` }, { status: 429 });
      const proposal = await rpc("mcp_propose_source", {
        p_target_url: address.url, p_canonical_url: address.url,
        p_proposed_by_actor_type: "human", p_proposed_by_actor_id: contributor.id,
        p_voyage: null, p_waypoint: null, p_region: null, p_person: null,
        p_reason: reasonOf(suggestion),
        p_original_target_url: suggestion.where,
        p_suggested_trust_mode: null, p_suggested_rights_class: null,
      });
      // scripts/notify_source_proposals.py reads PROPOSAL_ID from this row to tell the editor.
      const told = {
        actor: `contributor:${contributor.handle}`,
        action: proposal.is_new ? "propose_source" : "propose_source_additional",
        findings: [
          ["INFO", 0, `Proposed source URL: ${address.url}`],
          ["PROPOSAL_ID", 0, String(proposal.id)],
        ],
        carta_version: CARTA_VERSION,
      };
      // The proposal is recorded by now: a fault here must not ask the person to send it again.
      await dataApi("POST", "audit_log", told).catch(() => dataApi("POST", "audit_log", told))
        .catch((error) => console.error(`source proposal ${proposal.id} has no audit row, the editor was not alerted`, error));
      return NextResponse.json({ ok: true, proposal_id: Number(proposal.id) });
    }

    const note = noteOf(suggestion);
    return NextResponse.json({ ok: true, submission_id: await recordIdea(contributor, note.payload, note.fingerprint) });
  } catch (error) {
    if (error instanceof DuplicateSubmissionError)
      return NextResponse.json({ error: "You have already sent us this one." }, { status: 409 });
    console.error("source suggestion failed", error);
    return NextResponse.json({ error: "We could not record it just now. Try again in a moment." }, { status: 500 });
  }
}

/** An archive the atlas already reads, or one that is already waiting for the editor's verdict. */
async function alreadyKnown({ host }: { host: string }): Promise<boolean> {
  const shelves = await readShelves();
  if (!shelves) throw new Error("the source registry could not be read");
  if (readsHost(host, shelves)) return true;
  const waiting = await dataApi("GET", `source_proposals?status=eq.submitted&target_url=like.*${encodeURIComponent(`://${host}/`)}*&select=target_url&limit=50`);
  return (waiting ?? []).some((row: any) => addressOf(String(row.target_url))?.host === host);
}
