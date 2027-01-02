/**
 * The two caps that words shown in a browser quote. They stand apart from lib/agentCapabilities.ts because that module
 * reads the server's settings as it loads, and the card a chat shows under claim_task runs where there are none: with
 * them in one file the card stopped at its first line, "process is not defined".
 */
/** Failed deliveries one claim may carry before it expires. MUST match editorial_task_failure_cap() in SQL. */
export const TASK_DELIVERY_FAILURE_CAP = 3;
/**
 * Times one task may go back to its producer after an `unverifiable` crew review before the Desk decides
 * (supabase/agent_task_review_return.sql). MUST match editorial_task_return_cap() in SQL.
 */
export const TASK_RETURN_CAP = 2;
