/** Checks a map package in a local folder: npx tsx scripts/check_map.ts <folder>. The same check the delivery runs. */
import fs from "node:fs";
import path from "node:path";
import { checkMapPackage, MANIFEST, webpSize, type PackageFile } from "../lib/mapPackage";

const dir = process.argv[2];
if (!dir) { console.error("usage: check_map <folder>"); process.exit(2); }
const files: PackageFile[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    const b = fs.readFileSync(p), size = webpSize(b), rel = path.relative(dir, p).split(path.sep).join("/");
    files.push({ path: rel, bytes: b.length, format: size ? "webp" : rel.endsWith(".json") ? "json" : "other", ...size });
  }
})(dir);
let manifest: unknown = null;
try { manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), "utf8")); } catch (e) { console.error(`${MANIFEST}: ${(e as Error).message}`); }
const r = checkMapPackage(manifest, files);
for (const p of r.problems) console.log(`${p.at}: ${p.say}`);
console.log(`${r.ok ? "Ready to deliver" : `${r.problems.length} to fix`}. ${r.counts.stops} stops, ${r.counts.figures} figures, ${r.counts.pictures} pictures, ${(r.counts.bytes / 1e6).toFixed(1)} MB.`);
process.exit(r.ok ? 0 : 1);
