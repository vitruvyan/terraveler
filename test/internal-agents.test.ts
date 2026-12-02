import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isInternalHandle, isReservedHandle } from "../lib/internalAgents";

test("internal is an exact server allowlist, not a prefix", () => {
  assert.equal(isInternalHandle("terraveler-pipeline", {}), true);
  assert.equal(isInternalHandle("terraveler-reviewer", {}), true);
  assert.equal(isInternalHandle("terraveler-evil", {}), false);
  assert.equal(isInternalHandle("terraveler-evil", { INTERNAL_AGENT_HANDLES: "terraveler-evil, x" }), true);
  assert.equal(isInternalHandle("terraveler-pipeline", { INTERNAL_AGENT_HANDLES: "" }), false);
});

test("the terraveler prefix is reserved against case, separators and look-alikes", () => {
  for (const h of ["terraveler-x", "Terraveler-x", "terraveler_x", "terrave1er-x", "t3rraveler-x", "terraveler", "TERRAVELER9"])
    assert.equal(isReservedHandle(h), true, h);
  for (const h of ["traveler-x", "alice", "voyager-terra"]) assert.equal(isReservedHandle(h), false, h);
});
