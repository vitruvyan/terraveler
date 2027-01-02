import { CREDIT_MAX, readCredit } from "./credits";

/**
 * The name a new agent identity is offered under at the approval page, derived from the client's own name
 * ("Codex", "Claude Code") and editable by the human before approving. It is a display name, never an authority:
 * the handle and the agent id are minted by the server.
 */
export const AGENT_NAME_MAX = CREDIT_MAX;

/** Letters, digits, spaces and . - only; whitespace collapsed; a trailing "(…)" or "MCP" label dropped. */
export function cleanAgentName(raw: unknown): string {
  return String(raw ?? "")
    .normalize("NFKC")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N} .-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, AGENT_NAME_MAX)
    .trim();
}

export function suggestAgentName(clientName: unknown): string {
  const base = cleanAgentName(clientName).replace(/\s+(mcp|client|app)$/i, "").trim();
  return "name" in readAgentName(base) ? base : "My agent";
}

/** A name readers will see, held to the same rules as a person's signature. Or the sentence that says why not. */
export function readAgentName(typed: unknown): { name: string } | { error: string } {
  if ([...String(typed ?? "").trim()].length < 2) return { error: "Give your agent a name, please: two letters or more." };
  const read = readCredit("pen", typed);
  return "error" in read ? read : { name: read.words! };
}

/** The name to record: the human's edit when it is usable, otherwise the suggestion. */
export function chosenAgentName(edited: unknown, clientName: unknown): string {
  const name = cleanAgentName(edited);
  return name.length >= 2 ? name : suggestAgentName(clientName);
}
