/* How a person wants to be credited (supabase/contributor_credits.sql).
 *
 * No row, or a row without words, means no name: nobody is named until they ask
 * to be. The words are the person's own, shown beside their work and beside the
 * agents they answer for, so what could pass for somebody else's voice, an
 * address or a link is refused here and again by the database. */
import type { Read } from "./ownCrewFeed";

export type CreditKind = "none" | "pen" | "name";
export interface Credit { kind: CreditKind; words: string | null }
export const NO_CREDIT: Credit = { kind: "none", words: null };
export const CREDIT_MAX = 40;

/** Voices of the ship: a pen name must not speak for it. */
const TAKEN = /terraveler|vitruvyan|editor|reviewer|curator|publisher|pigafetta|admin|moderator|^(an? |the )?(agent|gate|guest|crew)$|no name|anonymous/i;

/** The credit as it will be kept, or the sentence that says why not. */
export function readCredit(kind: unknown, words: unknown): Credit | { error: string } {
  if (kind === "none") return NO_CREDIT;
  if (kind !== "pen" && kind !== "name") return { error: "Choose a name, a pen name or no name." };
  const said = typeof words === "string" ? words.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
  if ([...said].length < 2) return { error: "Write the name to show, or choose no name." };
  if ([...said].length > CREDIT_MAX) return { error: `At most ${CREDIT_MAX} characters, please.` };
  if (said.includes("@") || /\.\p{L}{2,}|www|https?/iu.test(said)) return { error: "A name only, please: no address and no link." };
  if (!/^[\p{L}\p{M}\p{N} .,'’-]+$/u.test(said) || !/\p{L}/u.test(said)) return { error: "Letters, numbers, spaces and simple punctuation only, please." };
  if (TAKEN.test(said)) return { error: "That name could be taken for the ship’s own crew. Choose another, please." };
  return { kind, words: said };
}

/** The words of everyone who chose some, by person. Until the table exists nobody is named. */
export async function creditsBy(read: Read): Promise<Map<number, string>> {
  const rows = await read("GET", "contributor_credits?words=not.is.null&withheld=is.false&limit=5000&select=human_principal_id,words").catch(() => []);
  return new Map((rows ?? []).map((r: any) => [Number(r.human_principal_id), String(r.words)]));
}
