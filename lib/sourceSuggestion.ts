import { contentFingerprint } from "./contentFingerprint";

/* A SOURCE SUGGESTED BY A PERSON.
 *
 * Two things can happen to it, and the difference is what the editor can do
 * with it:
 *
 *   - An archive Terraveler does not read yet goes to source governance
 *     (mcp_propose_source, the same intake an agent's suggest_source uses).
 *     Approving it there is what makes the archive readable.
 *   - Everything else is a note to the editor, kept as an idea of kind
 *     "source": one book inside an archive already trusted, a shelf mark with
 *     no address, or an archive that is already waiting for a verdict. The
 *     last one matters: a second intent on a pending proposal blocks its
 *     resolution altogether (mcp_resolve_source_proposal), so a second reader
 *     who names the same archive must not be attached to the first.
 */

export interface SourceSuggestion {
  name: string;
  where: string;
  language: string;
  why: string;
}

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

export function readSuggestion(body: any): SourceSuggestion {
  return { name: clean(body?.name, 180), where: clean(body?.where, 600), language: clean(body?.language, 80), why: clean(body?.why, 2000) };
}

/** What is still missing, in words the person can act on. */
export function missingIn(s: SourceSuggestion): string | null {
  return s.name.length < 4 || s.where.length < 4 ? "We need at least its name and where to find it." : null;
}

/** The public address of a page, without query or fragment; null for a shelf mark ("Cod.Pal.germ" has dots too) and for
 *  what governance cannot hold: a port, a password. */
export function addressOf(where: string): { url: string; host: string } | null {
  const raw = /^https?:\/\//i.test(where) ? where : /^(www\.\S+|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\/\S*)$/i.test(where) ? `https://${where}` : "";
  if (!raw || /\s/.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (u.username || u.password || u.port || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(u.hostname)) return null;
    return { url: `${u.protocol}//${u.hostname}${u.pathname}`, host: u.hostname };
  } catch {
    return null;
  }
}

/** What the editor reads beside an archive. The whole address is here when governance keeps less of it. */
export function reasonOf(s: SourceSuggestion): string {
  return [s.name, addressOf(s.where)?.url !== s.where && `Where: ${s.where}`, s.language && `Language: ${s.language}`, s.why].filter(Boolean).join("\n");
}

/** The same suggestion as a note to the editor, in the shape of an idea. */
export function noteOf(s: SourceSuggestion) {
  const description = [s.why, `Where: ${s.where}`, s.language && `Language: ${s.language}`].filter(Boolean).join("\n");
  const idea = { title: s.name, description, kind: "source" };
  return { payload: { ...idea, context: null, evidence: s.where }, fingerprint: contentFingerprint("idea", idea) };
}
