/**
 * The scene inside the chat (MCP Apps, the extension io.modelcontextprotocol/ui).
 *
 * A chat that can show one opens a card under claim_task: the crew at work on the task the agent has just taken
 * (components/chatScene). The card is a page of its own in the chat's sandbox. It has no session and no way out but the
 * chat, so it asks this server for news through SCENE_TOOL, over the same connection as the agent. A chat that cannot
 * show cards ignores all of this, and the agent hands over watch_url as before.
 *
 * MCP_CHAT_SCENE=0 takes the card away without a change to the code; like any variable, it counts from the next deployment.
 */
import type { Bearer } from "@/lib/oauth";
import { orreryAtlas } from "@/lib/orreryAtlas";
import { aboutTask, momentOf, tell, type TaskSceneAnswer } from "@/lib/ownCrew";
import { agentsOfPrincipal, trailFor, type Read } from "@/lib/ownCrewFeed";

export const CHAT_SCENE = (process.env.MCP_CHAT_SCENE ?? "").trim() !== "0";
/** Only the card calls it. The person watching is not the agent working, so a call leaves no mark on the agent. */
export const SCENE_TOOL = "read_task_scene";
export const SCENE_URI = "ui://terraveler/crew-scene.html";
/** A chat may show cards only to a server that says it has them, under this name in its capabilities. */
export const CARDS = "io.modelcontextprotocol/ui";

const SITE = "https://www.terraveler.com";
/** Everything the card may load: its own files, and the pictures the crew hands round. It may call no address at all. */
const UI = {
  csp: { connectDomains: [], resourceDomains: [SITE, "https://upload.wikimedia.org", "https://thumb.wikimedia.org"] },
  prefersBorder: false,
  availableDisplayModes: ["inline", "fullscreen"],
};

const SCENE_RESOURCE = {
  uri: SCENE_URI,
  name: "crew-scene",
  title: "Your agent at work",
  description: "The crew of Terraveler at work on one task, drawn as a scene. A chat shows it under claim_task.",
  mimeType: "text/html;profile=mcp-app",
  _meta: { ui: UI },
};

export const RESOURCES = CHAT_SCENE ? [SCENE_RESOURCE] : [];

/** The page itself. Its script and style are built by scripts/build_chat_scene.mjs, and the atlas is this release's. */
function page(): string {
  const atlas = orreryAtlas();
  const facts = JSON.stringify({ ...atlas, scroll: SITE + atlas.scroll, realms: atlas.realms.map((r) => ({ ...r, href: SITE + r.href })) }).replaceAll("<", "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${SCENE_RESOURCE.title}</title>
<link rel="stylesheet" href="${SITE}/chat-scene/card.css">
<script type="application/json" id="atlas">${facts}</script>
<script type="module" src="${SITE}/chat-scene/card.js"></script>
</head>
<body><div id="card"></div></body>
</html>`;
}

export function readResource(uri: unknown) {
  const found = RESOURCES.find((r) => r.uri === uri);
  return found ? [{ uri: found.uri, mimeType: found.mimeType, text: page(), _meta: found._meta }] : null;
}

/** One task of the calling agent, for the person this connection belongs to, and only while they answer for the agent. */
export async function taskScene(read: Read, bearer: Bearer, task: number): Promise<TaskSceneAnswer> {
  const agents = bearer.human_principal_id === null ? [] : await agentsOfPrincipal(read, bearer.human_principal_id);
  const agent = agents.find((a) => a.id === bearer.agent_id);
  if (!agent) return { agent: null, not: "person" };
  const trail = aboutTask(await trailFor(read, agent, Date.now(), task), task);
  // The conversation may be an old one, or somebody else's, and the agent connected to it now another one.
  if (!trail.deeds.length && !trail.holding) return { agent: null, not: "task" };
  return { agent: agent.id, moment: momentOf(trail), lines: tell(trail.deeds) };
}
