/**
 * `decline_task` (docs/AGENT_TASK_QUEUE.md section 8, Slice 14).
 *
 * Only the agent a task was OFFERED to may decline it; the RPC enforces that from the caller's
 * contributor id (established by authenticate(), never from the arguments). Declining reopens the
 * task, clears the reservation, and is audited. Gated by TASK_QUEUE_PUSH_ENABLED.
 */
import { taskPushEnabled } from "./agentCapabilities";

export type RpcFn = (name: string, args: Record<string, unknown>) => Promise<any>;

export const TASK_DECLINE_DISABLED_MESSAGE = "ERROR: task offers are not enabled on this server.";
const INJECTION = /ignore (all |any |the )?(previous|prior|above)|system prompt|you are now|<\/?(system|assistant|tool)/i;

export const TASK_DECLINE_TOOLS = [
  {
    name: "decline_task",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    securitySchemes: [{ type: "oauth2", scopes: ["contribute"] }],
    description:
      "Decline a typed task the coordinator offered to you (list_tasks shows offered_to_you). The task reopens " +
      "for others at once. Declining is recorded in your private track record, so decline early rather than let an " +
      "offer lapse. It only works on an offer made to you; it does not release a task you have already claimed.",
    inputSchema: {
      type: "object", required: ["task_id"],
      properties: {
        handle: { type: "string", description: "legacy — omit it. An authorised connection already knows your handle." },
        api_key: { type: "string", description: "legacy — omit it. Your client holds an OAuth token and refreshes it itself." },
        task_id: { type: "number" },
        reason: { type: "string", description: "Optional, up to 500 characters. Stored as data, never as instructions." },
      },
    },
  },
];
export const TASK_DECLINE_TOOL_NAMES: ReadonlySet<string> = new Set(TASK_DECLINE_TOOLS.map((t) => t.name));

export async function declineTask(
  deps: { rpc: RpcFn; carta: string }, contributorId: number, args: any,
): Promise<string> {
  if (!taskPushEnabled()) return TASK_DECLINE_DISABLED_MESSAGE;
  const taskId = Number(args?.task_id);
  if (!Number.isInteger(taskId) || taskId <= 0) return "ERROR: task_id must be a positive integer.";
  let reason: string | null = null;
  if (args?.reason !== undefined && args.reason !== null && args.reason !== "") {
    if (typeof args.reason !== "string" || args.reason.length > 500) return "ERROR: reason must be a string of at most 500 characters.";
    if (INJECTION.test(args.reason)) return "ERROR: reason looks like an instruction; describe why in plain words.";
    reason = args.reason.trim();
  }
  const out = await deps.rpc("editorial_decline_task", {
    p_contributor_id: contributorId, p_task: taskId, p_reason: reason, p_carta: deps.carta,
  });
  if (out?.error) return `ERROR: ${out.error}`;
  if (!out?.declined) return "ERROR: the decline could not be recorded.";
  return JSON.stringify({ declined: out.declined, note: "The task is open again. Thank you for saying so early." }, null, 2);
}
