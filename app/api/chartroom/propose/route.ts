import { NextResponse } from "next/server";
import { signedInHuman } from "@/lib/humanContributor";
import { DuplicateSubmissionError, contentFingerprint } from "@/lib/contentFingerprint";
import { recordIdea } from "@/lib/recordIdea";
import { dataApi } from "@/lib/deskAuth";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import { WORLD_KIND, worldRefusal, worldSlug } from "@/lib/worldProposal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A human proposing a new idea directly — the submission-side counterpart
 * to what suggest_source/propose_idea already do for an agent over MCP.
 * The form is components/contribute/ProposeForm.tsx. Same
 * type ("idea"), same status ("human-review", ideas skip peer review per
 * lib/gate.ts's NO_DOSSIER_TYPES), same audit trail shape as the MCP path,
 * so a human's proposal and an agent's proposal are indistinguishable to
 * the desk from here on.
 */

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function POST(req: Request) {
  try {
    const contributor = await signedInHuman(req);
    if (!contributor) {
      return NextResponse.json({ error: "Sign in to propose an idea." }, { status: 401 });
    }
    if (contributor.status !== "active") {
      return NextResponse.json({ error: "This contributor is suspended." }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const title = cleanText(body?.title, 180);
    const description = cleanText(body?.why, 4000);
    const kind = cleanText(body?.category, 40) || null;
    const context = cleanText(body?.context, 1000) || null;
    const evidence = cleanText(body?.evidence, 1000) || null;

    if (title.length < 4) {
      return NextResponse.json({ error: "Give the proposal a short, concrete title." }, { status: 400 });
    }
    if (description.length < 10) {
      return NextResponse.json({ error: "Explain why this belongs in the atlas." }, { status: 400 });
    }

    let world: { slug: string; work: string } | undefined;
    if (kind === WORLD_KIND) {
      if (!mapDrawingEnabled()) return NextResponse.json({ error: "Imaginary worlds cannot be proposed yet." }, { status: 400 });
      world = { slug: worldSlug(title), work: title };
      if (!world.slug) return NextResponse.json({ error: "Write the title in Latin letters too: the map is named after it." }, { status: 400 });
      const refusal = await worldRefusal(contributor.id, world.slug, dataApi);
      if (refusal) return NextResponse.json({ error: refusal }, { status: 400 });
    }

    const payload = { title, description, kind, context, evidence, ...(world && { world }) };
    // Fingerprinted on the same fields propose_idea uses (title/description/kind)
    // so a human and an agent proposing the identical idea are caught by the
    // same duplicate check, not two independent ones.
    const fp = contentFingerprint("idea", { title, description, kind });

    const submissionId = await recordIdea(contributor, payload, fp);
    return NextResponse.json({ ok: true, submission_id: submissionId, status: "human-review" });
  } catch (error: any) {
    if (error instanceof DuplicateSubmissionError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json({ error: String(error?.message || error) }, { status: 500 });
  }
}
