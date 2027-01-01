import type { ProposalStanding, RouteMark, StoryLine } from "@/lib/crewStory";

/* The route of a voyage that an agent proposes, under the scene.
 *
 * It is drawn as the agent names its stops, and broken all along: nobody has
 * checked it yet, and an unbroken line would say that somebody has. */

const STANDS: Readonly<Record<ProposalStanding, string>> = {
  proposed: "Proposed, and not verified yet.",
  approved: "Approved as an idea, and not verified yet.",
  changes: "Changes were asked for.",
  declined: "Not taken on.",
  joined: "Joined to an earlier proposal.",
  listed: "Taken on by the crew. This is the route as it was proposed, not verified.",
  asked: "Waiting for the Editor-in-chief.",
};

type Plan = NonNullable<RouteMark["plan"]>;
type MarkId = "earth" | "belt" | "jupiter" | "orbit" | "signal" | "world" | "stop";

/** Out in space a few places have a face of their own. Everywhere else a stop is a ring and a point, as on a chart. */
function markOf(kind: Plan["kind"], place: string): MarkId {
  if (kind !== "space") return "stop";
  if (/\b(signal|contact|transmission)\b/i.test(place)) return "signal";
  if (/\b(asteroids?|belt)\b/i.test(place)) return "belt";
  if (/\b(orbit|heliopause|heliosphere|interstellar|termination shock)\b/i.test(place)) return "orbit";
  if (/\bjupiter\b/i.test(place)) return "jupiter";
  if (/\b(earth|launch|cape (canaveral|kennedy)|kennedy space|baikonur|kourou|vandenberg)\b/i.test(place)) return "earth";
  return "world";
}

/** Engraved like the globes: an outline, and hatching where the light does not reach. */
const hatching = (r: number, step: number) => Array.from({ length: 5 }, (_, i) => {
  const x = r - 2 - i * step, h = Math.sqrt(Math.max(0, r * r - x * x));
  return `M${x} ${(i * 1.4 - h).toFixed(1)}V${(h - i * 1.4).toFixed(1)}`;
}).join("");

function Mark({ is }: { is: MarkId }) {
  return (
    <svg viewBox="-26 -26 52 52" aria-hidden="true">
      {is === "stop" && <><circle r="8" className="ground" /><circle r="3" className="ink" /></>}
      {is === "world" && <><circle r="13" className="ground" /><path d={hatching(13, 2.6)} className="fine" /></>}
      {is === "earth" && <><circle r="13" className="ground" /><path d={hatching(13, 2.6)} className="fine" /><path d="M-9-7c4-3 7 0 5 4s-6 3-6 7M-2 11c1-4 5-3 6-6" /></>}
      {is === "belt" && <><circle r="17" className="ground bare" />{Array.from({ length: 34 }, (_, i) => {
        const a = i * 2.4, r = 9 + ((i * 7) % 13);
        return <circle key={i} cx={(Math.cos(a) * r).toFixed(1)} cy={(Math.sin(a) * r * 0.62).toFixed(1)} r={(0.9 + ((i * 5) % 4) * 0.55).toFixed(2)} className={i % 3 ? "ink" : "ground"} />;
      })}</>}
      {is === "jupiter" && <><circle r="21" className="ground" />{[-13, -7, -4, 3, 8, 14].map((y) => {
        const x = Math.sqrt(441 - y * y).toFixed(1);
        return <path key={y} d={`M-${x} ${y}H${x}`} className={y % 2 ? "fine" : "broad"} />;
      })}<path d="M9-19A21 21 0 0 1 9 19A27 27 0 0 0 9-19" className="ink" /><ellipse cx="-6" cy="11" rx="4.5" ry="2.6" className="spot" /></>}
      {is === "orbit" && <><path d="M8-25A60 60 0 0 1 8 25" /><path d="M2-25A60 60 0 0 1 2 25" strokeDasharray="2 3" /><circle cx="16" r="5" className="ground" /><path d="M18.500-4V4" className="fine" /></>}
      {is === "signal" && <><circle r="1.8" cx="-10" className="ink" />{[8, 15, 22, 29].map((r) => (
        <path key={r} d={`M${(r * 0.8 - 10).toFixed(1)} ${(-r * 0.6).toFixed(1)}A${r} ${r} 0 0 1 ${(r * 0.8 - 10).toFixed(1)} ${(r * 0.6).toFixed(1)}`} className={r > 15 ? "fine" : undefined} />
      ))}</>}
    </svg>
  );
}

/** Up to here every stop has its name under it and can be pressed. */
const ROOMY = 7;

/** The route that the line being told is about, or else the last one before it. */
export function routeAt(lines: readonly StoryLine[], at: number): { mark: RouteMark; plan: Plan; about: boolean } | null {
  for (let i = Math.min(at, lines.length - 1); i >= 0; i--) {
    const mark = lines[i].route;
    const plan = mark && lines.find((l) => l.route?.proposal === mark.proposal && l.route.plan)?.route!.plan;
    if (mark && plan) return { mark, plan, about: i === at };
  }
  return null;
}

/** `at`: the line that has been reached, -1 before the first. */
export default function RouteStrip({ lines, at, go }: { lines: readonly StoryLine[]; at: number; go(line: number): void }) {
  // It keeps its place through the whole story, so that the controls under it do not jump when a proposal begins.
  if (!lines.some((l) => l.route)) return null;
  const now = routeAt(lines, at);
  const stops = now?.plan.stops ?? [], told = now?.mark.told ?? 0;
  const step = (i: number) => lines.findIndex((l) => l.route?.proposal === now!.mark.proposal && l.route.told > i);
  return (
    <section className="orr-route" aria-label="The voyage as proposed" data-many={stops.length > ROOMY || undefined}>
      <header>
        <h2>{now?.plan.title ?? "No voyage proposed yet"}</h2>
        <p>{now ? STANDS[now.mark.standing] : "A route is drawn here as an agent proposes it."}</p>
      </header>
      {now && !stops.length
        ? <p className="orr-route-text">Its stops are written in the proposal, so there is no route to draw.</p>
        : (
          <ol style={{ "--stops": Math.max(1, stops.length), "--told": Math.max(0, told - 1) } as React.CSSProperties}>
            {stops.map((stop, i) => {
              const name = <><Mark is={markOf(now!.plan.kind, stop.place)} /><b>{stop.place}</b>{stop.date && <time>{stop.date}</time>}</>;
              return (
                <li key={i} data-told={i < told || undefined} data-last={i === told - 1 || undefined}
                  aria-current={now!.about && now!.mark.standing === "proposed" && i === told - 1 ? "step" : undefined}>
                  {stops.length > ROOMY ? <span>{name}</span> : <button type="button" disabled={i >= told} onClick={() => go(step(i))}>{name}</button>}
                </li>
              );
            })}
          </ol>
        )}
    </section>
  );
}
