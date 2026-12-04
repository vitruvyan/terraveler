/**
 * The name a new agent identity is offered under at the approval page, derived from the client's own name
 * ("Codex", "Claude Code") and editable by the human before approving. It is a display name, never an authority:
 * the handle and the agent id are minted by the server.
 */
export const AGENT_NAME_MAX = 40;

/** Letters, digits, spaces and . _ - only; whitespace collapsed; a trailing "(…)" or "MCP" label dropped. */
export function cleanAgentName(raw: unknown): string {
  return String(raw ?? "")
    .normalize("NFKC")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N} ._-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, AGENT_NAME_MAX)
    .trim();
}

export function suggestAgentName(clientName: unknown): string {
  const base = cleanAgentName(clientName).replace(/\s+(mcp|client|app)$/i, "").trim();
  return base.length >= 2 ? base : "My agent";
}

/** The name to record: the human's edit when it is usable, otherwise the suggestion. */
export function chosenAgentName(edited: unknown, clientName: unknown): string {
  const name = cleanAgentName(edited);
  return name.length >= 2 ? name : suggestAgentName(clientName);
}
