import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

test("Jenkins owns automatic Terraveler validation", () => {
  const pipeline = read("Jenkinsfile");
  assert.match(pipeline, /checkout scm/);
  assert.match(pipeline, /CHECKED_OUT_SHA/);
  assert.match(pipeline, /npm ci/);
  assert.match(pipeline, /npm test/);
  assert.match(pipeline, /npm run build/);
  assert.match(pipeline, /Modern MCP smoke/);
});

test("GitHub-hosted checks run the same suites as Jenkins, without secrets", () => {
  const block = read("Jenkinsfile").split("def suites = [")[1].split("def failed")[0];
  const jenkins = [...block.matchAll(/'([\w-]+)': '([^']+)'/g)].map((m) => `${m[1]}\t${m[2]}`);
  const shared = read("scripts/ci/suites.tsv").trim().split("\n");
  assert.ok(jenkins.length > 30);
  assert.deepEqual(shared, jenkins);

  const checks = read(".github/workflows/checks.yml");
  assert.match(checks, /^ {2}pull_request:$/m);
  assert.doesNotMatch(checks, /pull_request_target|secrets\.|self-hosted/);
  assert.match(checks, /permissions:\n {2}contents: read\n/);
  assert.match(checks, /needs: \[tests, build\]\n {4}if: always\(\)/);
});

test("GitHub keeps editorial refresh and no OpenRouter review", () => {
  assert.equal(existsSync(".github/workflows/openrouter-review.yml"), false);
  assert.equal(existsSync(".github/scripts/openrouter_review.py"), false);
  assert.equal(existsSync(".github/workflows/world-events-refresh.yml"), true);
});
