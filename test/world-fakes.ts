/** The real SQL behind a small PostgREST, and a GitHub that keeps one repository in memory. For test/world-sync.test.ts. */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { GithubRefusal, type Github } from "@/lib/worldRepo";

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

export async function records() {
  const db = new PGlite();
  await db.exec(`create role terraveler_service; create role anon;
    create table contributors(id bigint primary key, handle text, status text not null default 'active');`);
  await db.exec(fs.readFileSync(new URL("../supabase/map_deliveries.sql", import.meta.url), "utf8"));
  const plain = (r: any) => JSON.parse(JSON.stringify(r));
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const keys = Object.keys(args);
    // As PostgREST answers what PostgreSQL refuses.
    const refused = (e: Error) => { throw new Error(`rpc ${name}: 400 ${e.message}`); };
    return ((await db.query(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) r`,
      keys.map((k) => args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k])).catch(refused)).rows[0] as any).r;
  };
  /** Only the filters our code uses; every column comes back, and a version brings its map. */
  const read = async (_m: string, path: string) => {
    const [table, query] = path.split("?"), where: string[] = [], values: unknown[] = [];
    let order = "", limit = "";
    for (const [k, v] of new URLSearchParams(query)) {
      if (k === "select") continue;
      if (k === "order") { order = ` order by ${v.replace(".", " ")}`; continue; }
      if (k === "limit") { limit = ` limit ${v}`; continue; }
      const m = /^(eq|neq|lt|is|not\.is|in)\.(.*)$/.exec(v)!;
      if (m[1] === "is") where.push(`${k} is null`);
      else if (m[1] === "not.is") where.push(`${k} is not null`);
      else if (m[1] === "in") { values.push(m[2].slice(1, -1).split(",")); where.push(`${k}::text = any($${values.length})`); }
      else { values.push(m[2]); where.push(`${k}::text ${{ eq: "=", neq: "<>", lt: "<" }[m[1]]} $${values.length}`.replace(/(\w+)::text < (\$\d+)/, "$1 < $2::bigint")); }
    }
    const rows = plain((await db.query(`select * from ${table}${where.length ? ` where ${where.join(" and ")}` : ""}${order}${limit}`, values)).rows);
    if (table === "world_versions") for (const r of rows) {
      r.map_deliveries = plain((await db.query("select * from map_deliveries where id = $1", [r.delivery_id])).rows[0]);
      r.map_deliveries.stops = r.map_deliveries.manifest.stops;
    }
    return rows;
  };
  return { db, rpc, read };
}

type Files = Record<string, Uint8Array | string>;
export function repository(first: Files) {
  const trees = new Map<string, Files>(), commits = new Map<string, { tree: string; parents: string[] }>(), ids = new WeakMap<object, string>();
  const idOf = (b: Uint8Array | string) => { if (typeof b === "string") return sha1(b); const had = ids.get(b) ?? createHash("sha1").update(b).digest("hex"); ids.set(b, had); return had; };
  const tree = (f: Files) => { const sha = sha1(Object.keys(f).sort().map((k) => `${k} ${idOf(f[k])}`).join("\n")); trees.set(sha, f); return sha; };
  const folder = (f: Files, name: string): Files => Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith(`${name}/`)).map(([k, v]) => [k.slice(name.length + 1), v]));
  const commit = (f: Files, parents: string[]) => { const t = tree(f), sha = sha1(`${t} ${parents} ${commits.size}`); commits.set(sha, { tree: t, parents }); return sha; };
  const files = (sha: string) => trees.get(commits.get(sha)!.tree)!;
  const state = { main: commit(first, []), pulls: [] as any[], comments: [] as string[], refuse: null as null | ((method: string, path: string) => number | void), reads: 0 };
  const refs = new Map<string, string>();
  const contains = (sha: string, want: string): boolean => sha === want || commits.get(sha)!.parents.some((p) => contains(p, want));
  const gh: Github = async (method, path, body: any) => {
    const no = state.refuse?.(method, path); if (no) throw new GithubRefusal(no, "refused");
    const [at] = path.split("?"), n = Number(/^(?:pulls|issues)\/(\d+)/.exec(at)?.[1]), p = state.pulls.find((x) => x.number === n);
    if (at === "git/ref/heads/main") return { object: { sha: state.main } };
    if (at.startsWith("git/commits/")) { const c = commits.get(at.slice(12))!; return { tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })) }; }
    if (at.startsWith("git/trees/")) { const f = trees.get(at.slice(10))!; return { tree: [...new Set(Object.keys(f).map((k) => k.split("/")[0]))].map((name) => Object.keys(f).includes(name) ? { path: name, type: "blob", sha: idOf(f[name]) } : { path: name, type: "tree", sha: tree(folder(f, name)) }) }; }
    if (method === "GET" && at === "pulls") return state.pulls.filter((x) => x.state === "open").map((x) => ({ number: x.number }));
    if (method === "GET" && at.endsWith("/files")) return Object.keys(p.change).map((filename) => ({ filename }));
    if (method === "GET" && /^pulls\/\d+$/.test(at)) return { number: n, state: p.state, draft: !!p.draft, base: { ref: "main" }, head: { sha: p.head }, user: { login: p.by } };
    if (method === "POST" && at === "git/refs") { refs.set(body.ref, body.sha); return {}; }
    if (at.startsWith("git/refs/heads/desk/")) { const ref = at.slice(4); if (!refs.has(ref)) throw new GithubRefusal(422, "no such reference"); if (method === "DELETE") refs.delete(ref); else refs.set(ref, body.sha); return null; }
    if (at === "merges") {
      const ref = `refs/heads/${body.base}`, base = refs.get(ref)!, q = state.pulls.find((x) => x.head === body.head);
      if (contains(base, body.head)) return null;
      if (q.conflict) throw new GithubRefusal(409, "conflict");
      const sha = commit({ ...files(base), ...q.change }, [base, body.head]); refs.set(ref, sha); return { sha };
    }
    if (at.endsWith("/comments")) { state.comments.push(body.body); return {}; }
    if (method === "PATCH" && /^pulls\//.test(at)) { p.state = body.state; return {}; }
    if (method === "POST" && at === "git/trees") {
      const e = body.tree[0], rest = Object.entries(trees.get(body.base_tree)!).filter(([k]) => !k.startsWith(`${e.path}/`));
      return { sha: tree({ ...Object.fromEntries(rest), ...Object.fromEntries(Object.entries(trees.get(e.sha)!).map(([k, v]) => [`${e.path}/${k}`, v])) }) };
    }
    if (method === "POST" && at === "git/commits") { const sha = sha1(`${body.tree} ${body.parents} ${commits.size}`); commits.set(sha, { tree: body.tree, parents: body.parents }); return { sha }; }
    if (method === "PATCH" && at === "git/refs/heads/main") {
      if (!contains(body.sha, state.main)) throw new GithubRefusal(422, "not a fast forward");
      state.main = body.sha; for (const q of state.pulls) if (q.state === "open" && contains(state.main, q.head)) q.state = "closed";
      return {};
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const fetchImpl = (async (url: string) => {
    const [, sha, name] = /terraveler-worlds\/([0-9a-f]{40})\/(.+)$/.exec(String(url))!;
    state.reads++;
    const f = files(sha)?.[decodeURIComponent(name)];
    return f === undefined ? new Response(null, { status: 404 }) : new Response(f as BodyInit);
  }) as unknown as typeof fetch;
  let n = 0;
  return { state, refs, gh, fetchImpl,
    push: (change: Files) => { state.main = commit({ ...files(state.main), ...change }, [state.main]); },
    propose: (change: Files, by = "painter") => { const p = { number: ++n, state: "open", by, change, head: commit({ ...files(state.main), ...change }, [state.main]) } as any; state.pulls.push(p); return p; },
    amend: (p: any, change: Files) => { p.change = { ...p.change, ...change }; p.head = commit({ ...files(state.main), ...p.change }, [p.head]); },
  };
}
