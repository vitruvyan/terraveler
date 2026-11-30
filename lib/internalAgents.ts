/**
 * Which handles are the ship's own instruments. Decided by a SERVER allowlist, never by a prefix anyone
 * could register: INTERNAL_AGENT_HANDLES (comma-separated exact handles; default "terraveler-pipeline" and
 * "terraveler-reviewer", the crew reviewer of ops/editorial/crew-reviewer-seed.sql). The `terraveler`
 * prefix is reserved at both register paths.
 */
export const DEFAULT_INTERNAL_HANDLES = ["terraveler-pipeline", "terraveler-reviewer"];

export function internalHandles(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.INTERNAL_AGENT_HANDLES;
  if (raw === undefined) return DEFAULT_INTERNAL_HANDLES;
  return raw.split(",").map((h) => h.trim()).filter(Boolean);
}

export const isInternalHandle = (handle: string, env: Record<string, string | undefined> = process.env): boolean =>
  internalHandles(env).includes(handle);

/** A handle that imitates an internal one: case, separators and common look-alikes folded. */
export function isReservedHandle(handle: string): boolean {
  const folded = String(handle).normalize("NFKD").toLowerCase()
    .replace(/0/g, "o").replace(/[1!|]/g, "l").replace(/3/g, "e").replace(/[^a-z]/g, "")
    .replace(/(.)\1+/g, "$1"); // doubled letters: "terraveler" and "teraveler" fold alike
  return folded.startsWith("teraveler");
}

export const RESERVED_HANDLE_MESSAGE =
  "ERROR: handles starting with 'terraveler' are reserved for the ship's own instruments. Choose another handle.";
