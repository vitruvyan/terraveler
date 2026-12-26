import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { safeReturnPath } from "../lib/returnPath";

const SITE = "https://www.terraveler.com";

test("a return path never leaves the site", () => {
  const hostile = [
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r\\evil.example",
    "\t//evil.example",
    " //evil.example",
    "/.//evil.example",
    "/./\\evil.example",
    "/a/..//evil.example",
    "/%2e//evil.example",
    "https://evil.example",
    "https:evil.example",
    "javascript:alert(1)",
    "evil.example",
    "//",
    "",
  ];
  for (const raw of hostile) assert.equal(safeReturnPath(raw), "", JSON.stringify(raw));
  for (const raw of [undefined, null, 7, ["/desk"]]) assert.equal(safeReturnPath(raw), "");
});

test("whatever is returned resolves to this site, and is stable when checked again", () => {
  const pieces = ["/", "\\", "\t", "\n", ".", "..", "%2e", "%5c", "@", ":", "?", "#", "evil.example"];
  for (const a of pieces) for (const b of pieces) for (const c of pieces) for (const d of pieces) {
    const raw = "/" + a + b + c + d;
    const out = safeReturnPath(raw);
    if (!out) continue;
    assert.equal(new URL(out, SITE).origin, SITE, JSON.stringify(raw));
    assert.equal(safeReturnPath(out), out, JSON.stringify(raw));
  }
});

test("legitimate return paths survive unchanged", () => {
  const authorize = "/oauth/authorize?" + new URLSearchParams({
    response_type: "code",
    client_id: "https://chat.example.com/client.json",
    redirect_uri: "http://127.0.0.1:53127/callback?a=1&b=2",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    resource: "https://www.terraveler.com/api/mcp",
    state: "a+b/c==\\ ' é",
    scope: "atlas:read tasks:write",
  });
  for (const path of [
    "/", "/account", "/account/agents", "/account#my-agents", "/desk", "/desk/voyages/cartier-1534?tab=log",
    "/contribute?mode=propose", "/contribute?mode=agent-setup", "/link", "/link?code=ABCD-EFGH", authorize,
  ]) assert.equal(safeReturnPath(path), path);
});

test("no page or component keeps its own copy of the rule", () => {
  const files = ["app", "components"].flatMap((dir) =>
    (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => join(dir, f)));
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    assert.ok(!/startsWith\(["']\/["']\)\s*&&\s*!\w+\.startsWith\(["']\/\/["']\)/.test(source), `${file} should use safeReturnPath`);
  }
  for (const file of ["app/login/page.tsx", "app/signup/page.tsx", "components/AccountAuth.tsx", "components/AccountPanel.tsx"])
    assert.match(readFileSync(file, "utf8"), /safeReturnPath\(/, file);
});
