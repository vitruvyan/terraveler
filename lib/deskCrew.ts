/* The crew page, as data. What the page says about the team is derived here
   from the saved configurations and the Limen catalogue, so the sentence at
   the top cannot disagree with the roster under it. */

type Agent = { agent_key: string; name: string; model: string; enabled: boolean };

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const count = (n: number) => WORDS[n] ?? String(n);

/** The figure and the sentence the page opens with. The figure is the enabled configurations. */
export function crewSummary(agents: Agent[]): { figure: string; line: string; detail: string; quiet: boolean } {
  const enabled = agents.filter(a => a.enabled).length;
  const paused = agents.length - enabled;
  if (agents.length === 0) return { figure: "0", line: "No agent is configured.", detail: "Create an agent to define its role, model and instructions.", quiet: true };
  return {
    figure: String(enabled),
    line: `${enabled === 1 ? "configuration is" : "configurations are"} enabled`,
    detail: paused === 0 ? `${count(agents.length)} ${agents.length === 1 ? "agent" : "agents"} in all, none paused.` : `${count(agents.length)} ${agents.length === 1 ? "agent" : "agents"} in all. ${count(paused)} ${paused === 1 ? "is" : "are"} paused.`,
    quiet: enabled === 0,
  };
}

export type ModelUse = { id: string; listed: boolean; agents: string[] };

/** Every model the page has to account for: the ones Limen lists, then the ones
    a configuration names that Limen does not list. Each with who uses it. */
export function modelUse(agents: Agent[], models: { id: string }[]): ModelUse[] {
  const by = (id: string) => agents.filter(a => a.model === id).map(a => a.name);
  const listed = models.map(m => ({ id: m.id, listed: true, agents: by(m.id) }));
  const known = new Set(models.map(m => m.id));
  const unlisted = [...new Set(agents.map(a => a.model).filter(id => id && !known.has(id)))].map(id => ({ id, listed: false, agents: by(id) }));
  return [...listed, ...unlisted];
}

/** An enabled configuration whose model Limen does not list cannot run. Only said when the catalogue was actually read. */
export function cannotRun(agent: Agent, models: { id: string }[], gatewayReady: boolean): boolean {
  return gatewayReady && agent.enabled && !models.some(m => m.id === agent.model);
}
