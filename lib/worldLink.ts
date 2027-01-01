/** Whether the worlds repository is linked (docs/WORLDS_REPOSITORY.md), and which. Pure: what talks to it is lib/worldRepo.ts. */
export type Env = Record<string, string | undefined>;
/** The worlds that live there, each in the folder of its own name. */
export const LINKED_WORLDS: readonly string[] = ["inferno"];

export const worldsRepo = (env: Env = process.env): string => {
  const name = (env.WORLDS_REPO ?? "").trim();
  return /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(name) ? name : "vitruvyan/terraveler-worlds";
};
export const key = (env: Env) => (env.WORLDS_GITHUB_TOKEN ?? "").trim();
export const secret = (env: Env) => (env.WORLDS_WEBHOOK_SECRET ?? "").trim();
/** Off until both values are there. */
export const worldsLinked = (env: Env = process.env): boolean => !!key(env) && !!secret(env);
