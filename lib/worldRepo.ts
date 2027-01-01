/**
 * The repository where several people paint one world (docs/WORLDS_REPOSITORY.md), and the few calls we make to GitHub
 * about it. Nothing in it is ever run: we read one JSON file and WebP pictures, as for any other map.
 *
 * The key (WORLDS_GITHUB_TOKEN) opens that one repository, and is sent only to api.github.com.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { key, secret, worldsRepo, type Env } from "@/lib/worldLink";

export { LINKED_WORLDS, worldsLinked, worldsRepo } from "@/lib/worldLink";

/** Whether GitHub signed these very bytes with our secret. */
export function signedByGithub(body: string, signature: string | null, env: Env = process.env): boolean {
  if (!secret(env) || !signature) return false;
  const ours = Buffer.from(`sha256=${createHmac("sha256", secret(env)).update(body).digest("hex")}`), theirs = Buffer.from(signature);
  return ours.length === theirs.length && timingSafeEqual(ours, theirs);
}

export class GithubRefusal extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export type Github = (method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => Promise<any>;
const headers = (env: Env, accept: string) => ({ Accept: accept, Authorization: `Bearer ${key(env)}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "terraveler-worlds" });

/** Calls under /repos/<our repository>/. */
export const github = (env: Env = process.env, fetchImpl: typeof fetch = fetch): Github => async (method, path, body) => {
  const res = await fetchImpl(`https://api.github.com/repos/${worldsRepo(env)}/${path}`, { method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20_000),
    headers: { ...headers(env, "application/vnd.github+json"), ...(body !== undefined && { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) {
    let said = ""; try { said = String(JSON.parse(text).message ?? ""); } catch { /* not JSON */ }
    // GitHub says "slow down" with the same number as "no".
    const status = res.status === 403 && (/rate limit/i.test(said) || res.headers.get("retry-after") || res.headers.get("x-ratelimit-remaining") === "0") ? 429 : res.status;
    throw new GithubRefusal(status, `GitHub ${method} ${path}: ${res.status} ${said.slice(0, 200)}`);
  }
  return text ? JSON.parse(text) : null;
};

/** Reads a file of our private repository through the API; any other address goes where it says, without the key. */
export const worldsFetch = (env: Env = process.env, fetchImpl: typeof fetch = fetch): typeof fetch => (input, init) => {
  const at = `https://raw.githubusercontent.com/${worldsRepo(env)}/`, url = String(input);
  if (!key(env) || !url.startsWith(at)) return fetchImpl(input, init);
  const [commit, ...path] = url.slice(at.length).split("/");
  return fetchImpl(`https://api.github.com/repos/${worldsRepo(env)}/contents/${path.join("/")}?ref=${commit}`, { ...init, cache: "no-store", headers: headers(env, "application/vnd.github.raw+json") });
};
