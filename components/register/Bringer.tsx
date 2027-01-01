import type { Bringer as Who, PublicAgent } from "@/lib/publicWork";

/** "Marta, with the agent Claude 14f4". Nobody is named who did not ask to be. */
export default function Bringer({ by, agent }: { by: Who; agent: PublicAgent | null }) {
  const named = agent && <>{agent.name}{agent.mark && <> <span className="wf-mark">{agent.mark}</span></>}</>;
  if (by.is === "alone") return <><b>{named}</b>, an agent on its own</>;
  if (by.is === "unnamed") return agent ? <><b>{named}</b>, for someone who prefers no name</> : <>Someone who prefers no name, by hand</>;
  return agent ? <><b>{by.name}</b>, with the agent {named}</> : <><b>{by.name}</b>, by hand</>;
}
