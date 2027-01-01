import { test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/backend-env";
import { loadIdeas } from "../lib/ideaDispatchRunner";

test("a suggested source waits for the editor: the dispatcher never takes it", async () => {
  const row = (id: number, kind?: string) => ({ id, type: "idea", status: "human-review", payload: { title: "x", kind } });
  const ideas = await loadIdeas(async () => [row(1, "voyage"), row(2, "source"), row(3)], 10);
  assert.deepEqual(ideas.map((i) => i.id), [1, 3]);
});
