/**
 * The operator's switch for the RFC 8628 device flow (OAUTH_DEVICE_FLOW_ENABLED=1). Off by default: turn it on only
 * after supabase/oauth_device.sql is applied. While off nothing advertises the flow and every device endpoint refuses.
 * No backend imports, so static routes and the MCP instructions can read it.
 */
export function deviceFlowEnabled(): boolean {
  return (process.env.OAUTH_DEVICE_FLOW_ENABLED ?? "").trim() === "1";
}
