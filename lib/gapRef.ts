/** The one pattern that links free text to a gap: an explicit "Gap ID <n>" reference,
 * digit-bounded so "gap 8" never matches "gap 81". Shared by the MCP route and the
 * task delivery check so both read a reason the same way. */
export const gapRefPattern = (gapId: number) =>
  new RegExp(`\\bgap[\\s_-]*(?:id)?[\\s_-]*#?[\\s_-]*0*${gapId}\\b`, "i");

/** Every gap id a text references, de-duplicated (same grammar as gapRefPattern). */
export function gapRefIds(text: string): number[] {
  const ids = new Set<number>();
  for (const m of text.matchAll(/\bgap[\s_-]*(?:id)?[\s_-]*#?[\s_-]*0*(\d+)\b/gi)) ids.add(Number(m[1]));
  return [...ids];
}
