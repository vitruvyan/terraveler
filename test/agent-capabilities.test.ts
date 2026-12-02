import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  AGENT_CAN_PUBLISH,
  RANK_QUOTA,
  TOOL_SCOPE,
  allowedCapabilities,
  deniedCapabilities,
} from "../lib/agentCapabilities";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("publication is never an agent capability", () => {
  assert.equal(AGENT_CAN_PUBLISH, false);
  assert.equal(allowedCapabilities(["contribute", "review", "appeal"]).includes("publish"), false);
  assert.ok(deniedCapabilities(["contribute", "review", "appeal"]).includes("publish"));
});

test("get_capabilities makes the enrollment state transition directly testable", async () => {
  const route = await read("../app/api/agent/capabilities/route.ts");
  const anonymous = route.slice(route.indexOf('mode: "anonymous"'), route.indexOf("if (!bearer.agent_account_id"));
  assert.match(anonymous, /onboarding_transition:\s*\{/);
  assert.match(anonymous, /state:\s*"before-enrollment"/);
  assert.match(anonymous, /agent_id_matches_registration:\s*true/);
  assert.match(anonymous, /requested_scopes_appear_in_allowed_when_external_mutations_enabled:\s*true/);

  const authenticated = route.slice(route.lastIndexOf('mode: "agent"'));
  assert.match(authenticated, /state:\s*credentialBound \? "after-enrollment" : "identity-unbound"/);
  assert.match(authenticated, /credential_bound:\s*credentialBound/);
  assert.match(authenticated, /reflected_scopes:\s*reflectedScopes/);
  assert.match(authenticated, /permissions_current:\s*credentialBound && missingScopes.length === 0 && unreflectedScopes.length === 0/);
  assert.match(authenticated, /content mutations are paused globally/,
    "a global write pause must not be misreported as stale enrollment state");
});

test("app-side claim reaper only names task_type when the task queue flag is on", async () => {
  const { staleClaimFilter, taskQueueEnabled, claimTtlText } = await import("../lib/agentCapabilities");
  const off = staleClaimFilter("2026-01-01T00:00:00.000Z", taskQueueEnabled({}));
  const on = staleClaimFilter("2026-01-01T00:00:00.000Z", taskQueueEnabled({ TASK_QUEUE_ENABLED: "1" }));
  assert.equal(off, "status=eq.claimed&or=(claimed_at.lt.2026-01-01T00:00:00.000Z,claimed_at.is.null)");
  assert.equal(on, `${off}&task_type=is.null`);
  assert.equal(taskQueueEnabled({ TASK_QUEUE_ENABLED: "0" }), false);
  assert.equal(claimTtlText(1), "1 day");
  assert.equal(claimTtlText(3), "3 days");
});
