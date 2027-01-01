/**
 * The limits a written stage, opening page or figure's page is held to, and the sentence that tells them to the
 * writer. Kept together: a limit the writer is not told costs it one of its few tries. Pure, no imports of the
 * checks themselves (lib/stageDraft.ts, lib/taskDelivery.ts read the numbers from here).
 */
import { TASK_DELIVERY_FAILURE_CAP } from "./agentCapabilities";

/** Characters of one quoted passage. */
export const SPAN_MIN = 8, SPAN_MAX = 600;
export const PARAGRAPHS_MAX = 8, PARAGRAPH_MIN = 40, PARAGRAPH_MAX = 1500, PROSE_MIN = 200, PROSE_MAX = 4000;
export const PASSAGES_PER_PARAGRAPH = 3, PASSAGES_MAX = 10;
/** The database holds 16,384 bytes of evidence per delivery, measured after jsonb adds its own spacing. */
export const DRAFT_EVIDENCE_BYTES = 15_000;
/** The opening page's own record: characters, shortest and longest. Shortest 0 = may be left out. */
export const VOYAGE_TEXT = { navigator: [1, 120], ships: [0, 200], sponsor: [0, 200], what_was_lost: [20, 600] } as const;

export const draftLimits = (paragraphsMin: 1 | 2): string =>
  `Limits, all checked by the server: ${paragraphsMin} to ${PARAGRAPHS_MAX} paragraphs of ${PARAGRAPH_MIN} to ${PARAGRAPH_MAX} characters, ${PROSE_MIN} to ${PROSE_MAX} characters in all; ` +
  `1 to ${PASSAGES_PER_PARAGRAPH} passages a paragraph and at most ${PASSAGES_MAX} in the whole delivery; each passage ${SPAN_MIN} to ${SPAN_MAX} characters; ` +
  `prose and passages together under ${DRAFT_EVIDENCE_BYTES} bytes; plain text, no links or markup. Count before you deliver: failed delivery number ${TASK_DELIVERY_FAILURE_CAP} ends your claim. `;
