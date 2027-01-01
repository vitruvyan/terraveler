/** Checks a map package in a local folder: npx tsx scripts/check_map.ts <folder> [--sample].
 *  The rules are check_map's; this one also sees the files the manifest does not name, which check_map never reads. */
import fs from "node:fs";
import path from "node:path";
import { checkMapPackage, MANIFEST, webpCut, webpSize, type PackageFile } from "../lib/mapPackage";

const dir = process.argv[2];
if (!dir) { console.error("usage: check_map <folder>"); process.exit(2); }
const files: PackageFile[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    const b = fs.readFileSync(p), size = webpSize(b), rel = path.relative(dir, p).split(path.sep).join("/");
    files.push({ path: rel, bytes: b.length, format: size ? "webp" : rel.endsWith(".json") ? "json" : "other", ...size, cut: size !== null && webpCut(b) });
  }
})(dir);
let manifest: unknown = null;
try { manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), "utf8")); } catch (e) { console.error(`${MANIFEST}: ${(e as Error).message}`); }
const r = checkMapPackage(manifest, files, { sample: process.argv.includes("--sample") });
for (const p of r.problems) console.log(`${p.at}: ${p.say}`);
console.log(`${r.ok ? "Ready to deliver" : `${r.problems.length} to fix`}. ${r.counts.stops} stops, ${r.counts.figures} figures, ${r.counts.pictures} pictures, ${(r.counts.bytes / 1e6).toFixed(1)} MB.`);
process.exit(r.ok ? 0 : 1);
