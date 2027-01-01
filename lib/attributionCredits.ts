import type { ProvenanceEntry } from "./types";

/** English labels for the `contributor:<task_type>` roles (docs/AGENT_TASK_QUEUE.md section 7). */
const CONTRIBUTOR_LABEL: Record<string, string> = {
  find_source: "Found a source", extract_passage: "Extracted a passage", verify_coordinate: "Verified a coordinate",
  find_image: "Found an image", review_evidence: "Reviewed evidence", review_section: "Reviewed a section",
};
export function contributorCredits(agents: ProvenanceEntry["agents"]): { role: string; label: string; agent_key: string; model: string | null }[] {
  if (!Array.isArray(agents)) return [];
  return agents
    .filter((a) => a && typeof a.role === "string" && a.role.startsWith("contributor:") && typeof a.agent_key === "string" && a.agent_key)
    .map((a) => ({ role: a.role, label: CONTRIBUTOR_LABEL[a.role.slice("contributor:".length)] ?? "Contributed evidence", agent_key: a.agent_key, model: a.model ?? null }));
}


/** A handle minted for an agent, and not a name that a person gave. */
export const isAgentHandle = (ideator: string | null | undefined): boolean => /^(scribe|traveler)-[0-9a-f]+$/.test(ideator ?? "");
