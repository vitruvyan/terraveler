import { CARTA_VERSION } from "./carta";
import { DuplicateSubmissionError, isUniqueViolation } from "./contentFingerprint";
import { dataApi } from "./deskAuth";

/** Writes what a person proposed on the website as an idea awaiting the editor, with its line in the audit log. */
export async function recordIdea(
  contributor: { id: number; handle: string },
  payload: Record<string, unknown>,
  fingerprint: string,
): Promise<number> {
  let rows;
  try {
    rows = await dataApi("POST", "submissions", {
      contributor_id: contributor.id,
      type: "idea",
      target_voyage: null,
      payload,
      status: "human-review",
      content_fingerprint: fingerprint,
      carta_version: CARTA_VERSION,
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await dataApi(
      "GET",
      `submissions?contributor_id=eq.${contributor.id}` +
        `&content_fingerprint=eq.${encodeURIComponent(fingerprint)}` +
        `&status=not.in.(rejected,curator-rejected)&select=id&limit=1`,
    );
    throw new DuplicateSubmissionError(existing?.[0]?.id ?? null);
  }
  const id = Number(rows[0].id);
  await dataApi("POST", "audit_log", {
    submission_id: id,
    actor: `contributor:${contributor.handle}`,
    action: "proposal",
    verdict: null,
    findings: null,
    carta_version: CARTA_VERSION,
  });
  return id;
}
