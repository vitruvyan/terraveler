import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
function withoutCss<T>(load: () => T): T {
  const extensions = require.extensions;
  const previous = extensions[".css"];
  extensions[".css"] = () => {};
  try { return load(); } finally { if (previous) extensions[".css"] = previous; else delete extensions[".css"]; }
}
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "");

test("an addition to a voyage is placed by its date, never by the submission's own sequence number", () => {
  const Brief = withoutCss(() => require("../components/desk/SubmissionBrief").default);
  const render = (payload: unknown) => text(renderToStaticMarkup(React.createElement(Brief, { type: "enrichment", payload })));
  const added = render({ meta: { target_voyage: "xuanzang-629" }, waypoints: [{ seq: 15, arrival_date: "0645-02-01" }] });
  assert.match(added, /Would add 1 new stage to xuanzang-629, placed by date \(645\)\./);
  assert.doesNotMatch(added, /stage 15/);
  assert.match(render({ meta: { target_voyage: "x" }, waypoints: [{ seq: 2 }] }), /placed by date; no arrival date is recorded\./);
  assert.match(render({ meta: {}, waypoints: [{ seq: 1, arrival_date: "1519-09-20" }, { seq: 2, arrival_date: "1520-03-31" }] }), /Would add 2 new stages, stages 1–2\./);
});

test("a reviewer's issues are read as a list; an empty record is said; another shape is shown as recorded", () => {
  const { ReviewFindings } = withoutCss(() => require("../components/desk/SubmissionQueue"));
  const render = (findings: unknown) => renderToStaticMarkup(React.createElement(ReviewFindings, { findings }));
  assert.match(render(["The date is not in the source.", "<b>x</b>"]), /<ol class="review-findings"><li>The date is not in the source\.<\/li><li>&lt;b&gt;x&lt;\/b&gt;<\/li><\/ol>/);
  assert.match(render([]), /No issue recorded\./);
  assert.match(render([["ESCALATE", 0, "unclear"]]), /<pre>/);
});
