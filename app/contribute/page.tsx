import type { Metadata } from "next";
import Link from "next/link";
import { permanentRedirect } from "next/navigation";
import TitlePage from "@/components/TitlePage";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import ChartroomBoard from "@/components/ChartroomBoard";
import ChartroomSources from "@/components/ChartroomSources";
import ChartroomPage from "@/components/chartroom/ChartroomPage";
import "@/components/engraving/engraving.css";
import ConnectPage from "@/components/connect/ConnectPage";
import { blankKind, blankOf, isFree, type TypedTask } from "@/lib/blankStops";
import type { Blank } from "@/lib/blanks";
import { CHARTROOM, CONNECT_AGENT, CREW } from "@/lib/nav";
import { POSTGREST_SERVICE_KEY, POSTGREST_URL } from "@/lib/backendConfig";
import { ATLAS } from "@/lib/voyages";
import { adaptEditorialGap, type ChartroomWaypoint, type LegacyEditorialGap } from "@/lib/chartroom";

type Query = Record<string, string | string[] | undefined>;

/** "agent-quick" was a second agent page; old links to it land on the one that replaced both. */
const connects = ({ mode }: Query) => [mode].flat()[0] === "agent-setup" || [mode].flat()[0] === "agent-quick";

export async function generateMetadata({ searchParams }: { searchParams: Promise<Query> }): Promise<Metadata> {
  return connects(await searchParams)
    ? {
        title: CONNECT_AGENT.label,
        description: "Give your own assistant one address, and it can do small research tasks for the atlas while you watch it work.",
      }
    : {
        title: "The Chartroom",
        description: "Some stops of the atlas still have no picture, or no words from the voyage. Choose one and send your own agent to find what is missing.",
      };
}

export const revalidate = 120;

function dataHeaders(): Record<string, string> {
  const out: Record<string, string> = {};
  if (POSTGREST_SERVICE_KEY) {
    out.apikey = POSTGREST_SERVICE_KEY;
    out.Authorization = `Bearer ${POSTGREST_SERVICE_KEY}`;
  }
  return out;
}

type ChartroomQuery = { voyage?: string | null; waypoint?: number | null };
type ChartroomLoad = { waypoints: ChartroomWaypoint[] | null; contextualReady: boolean };

function mapProjection(row: any): ChartroomWaypoint {
  const accountId = Number(row.requested_agent_account_id);
  return {
    id: Number(row.id),
    title: String(row.title),
    description: row.description ?? null,
    type: row.type,
    priority: Number(row.priority),
    status: row.status,
    takenBy: row.taken_by_handle ?? null,
    takenAt: row.taken_at ?? null,
    context: {
      type: row.context_type ?? null,
      voyage: row.context_voyage ?? null,
      waypointSeq: Number.isInteger(row.context_waypoint_seq) ? Number(row.context_waypoint_seq) : null,
      place: row.context_place ?? null,
    },
    requestedVoyager: Number.isInteger(accountId) && accountId > 0
      ? {
          accountId,
          agentId: row.requested_agent_id ?? null,
          name: row.requested_agent_name ?? null,
          handle: row.requested_agent_handle ?? null,
        }
      : null,
    storage: "editorial_gaps",
  };
}

async function getWaypoints(query: ChartroomQuery): Promise<ChartroomLoad> {
  if (!POSTGREST_URL) return { waypoints: null, contextualReady: false };
  const contextual = Boolean(query.voyage && query.waypoint);

  try {
    const filters = contextual
      ? `&context_voyage=eq.${encodeURIComponent(String(query.voyage))}` +
        `&context_waypoint_seq=eq.${Number(query.waypoint)}`
      : "";
    const response = await fetch(
      `${POSTGREST_URL}/rest/v1/chartroom_waypoints?status=in.(open,taken)` +
        `${filters}&order=priority.asc,id.asc` +
        `&select=id,title,description,type,priority,status,taken_by_handle,taken_at,` +
        `context_type,context_voyage,context_waypoint_seq,context_place,` +
        `requested_agent_account_id,requested_agent_id,requested_agent_name,requested_agent_handle`,
      { headers: dataHeaders(), next: { revalidate: 120 } },
    );
    if (response.ok) {
      const rows = await response.json();
      return { waypoints: rows.map(mapProjection), contextualReady: true };
    }
    if (contextual) return { waypoints: null, contextualReady: false };
  } catch {
    if (contextual) return { waypoints: null, contextualReady: false };
  }

  try {
    const response = await fetch(
      `${POSTGREST_URL}/rest/v1/editorial_gaps?status=in.(open,claimed)` +
        `&order=priority.asc,id.asc` +
        `&select=id,title,description,kind,priority,status,claimed_by,claimed_at`,
      { headers: dataHeaders(), next: { revalidate: 120 } },
    );
    if (!response.ok) return { waypoints: null, contextualReady: false };
    const gaps = (await response.json()) as LegacyEditorialGap[];
    return { waypoints: gaps.map(adaptEditorialGap), contextualReady: false };
  } catch {
    return { waypoints: null, contextualReady: false };
  }
}

const CREW_ONLY_TASKS = new Set(["review_evidence"]);

/** The typed research tasks by id: the only rows an agent can take through MCP (claim_task).
 *  The untyped Chartroom gaps are the website's, so their cards must not hand an agent a prompt.
 *  Null when they could not be read: which rows are an agent's is then not known. */
async function getTypedTasks(): Promise<Map<number, TypedTask> | null> {
  if (!POSTGREST_URL) return null;
  try {
    const response = await fetch(
      `${POSTGREST_URL}/rest/v1/editorial_gaps?task_type=not.is.null&status=in.(open,claimed)&select=id,task_type,queue_state,claim_expires_at,offer_expires_at&limit=1000`,
      { headers: dataHeaders(), next: { revalidate: 120 } },
    );
    if (!response.ok) return null;
    const rows = (await response.json()) as ({ id: number } & TypedTask)[];
    return new Map(rows.map((row) => [Number(row.id), row]));
  } catch {
    return null;
  }
}

function idIn(value: string | string[] | undefined): number | undefined {
  const id = Number([value].flat()[0]);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function parseFilter(searchParams: Query): ChartroomQuery {
  const voyageRaw = Array.isArray(searchParams.voyage) ? searchParams.voyage[0] : searchParams.voyage;
  const waypointRaw = Array.isArray(searchParams.waypoint) ? searchParams.waypoint[0] : searchParams.waypoint;
  const voyage = typeof voyageRaw === "string" && /^[a-z0-9][a-z0-9-]{0,99}$/.test(voyageRaw) ? voyageRaw : null;
  const waypoint = Number(waypointRaw);
  return { voyage, waypoint: Number.isInteger(waypoint) && waypoint > 0 ? waypoint : null };
}

interface CategoryInfo {
  id: string;
  label: string;
  description: string;
}

const ALL_CATEGORIES: CategoryInfo[] = [
  { id: "all", label: "All", description: "Anything the atlas is missing." },
  { id: "stories", label: "Stories", description: "Narratives, missing voyage material and translations." },
  { id: "images", label: "Images", description: "Historical images, engravings, maps and visual evidence." },
  { id: "peoples", label: "Peoples & Encounters", description: "Historical and cultural context around encounters represented in voyages." },
  { id: "places", label: "Places", description: "Historical locations, coordinates and geographical verification." },
  { id: "topics", label: "Topics", description: "Themes that connect several voyages across the atlas." },
  { id: "review", label: "Corrections", description: "Published claims to check against their sources and correct." },
];

const ROOM_META: Record<"propose" | "sources", { title: string; dek: string }> = {
  propose: {
    title: "Propose",
    dek: "Tell us what is missing: a voyage, a place, a perspective, a topic that crosses several voyages.",
  },
  sources: {
    title: "Sources",
    dek: "See what the atlas trusts, in which languages, and propose a new source.",
  },
};

export default async function Chartroom({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  const resolvedParams = await searchParams;
  const modeRaw = Array.isArray(resolvedParams.mode) ? resolvedParams.mode[0] : resolvedParams.mode;
  // The crew has a page of its own now; links and bookmarks to its old room still arrive.
  if (modeRaw === "crew") permanentRedirect(CREW.href);
  const task = idIn(resolvedParams.task);
  if (connects(resolvedParams)) {
    // The words must not send an agent to a task that is gone: without one, it chooses for itself.
    const known = task ? await getTypedTasks() : null;
    const open = task && known && !(known.has(task) && isFree(known.get(task)!)) ? undefined : task;
    return <><SiteHeader /><ConnectPage task={open} /><SiteFooter /></>;
  }
  const filter = parseFilter(resolvedParams);
  const contextual = Boolean(filter.voyage && filter.waypoint);
  const [loaded, typed] = await Promise.all([getWaypoints(filter), getTypedTasks()]);
  const waypoints = loaded.waypoints
    // Reviewing a delivery is the crew's work: it is never shown as something to take on.
    ?.filter((wp) => !CREW_ONLY_TASKS.has(typed?.get(wp.id)?.task_type ?? ""))
    .map((wp) => ({ ...wp, agentTask: !!typed?.has(wp.id), awaitingReview: typed?.get(wp.id)?.queue_state === "delivered" })) ?? null;

  if (contextual) {
    return (
      <>
        <SiteHeader />
        <TitlePage
          eyebrow="Contribute"
          title={CHARTROOM.label}
          dek={`Tasks attached to stop ${filter.waypoint} of “${ATLAS.find((v) => v.slug === filter.voyage)?.title ?? filter.voyage}”. This is the same work surfaced by Contribute in the Atlas.`}
        >
          <section className="engraved">
          {loaded.contextualReady
            ? <ChartroomBoard initial={waypoints ?? []} category="all" mode="ongoing" />
            : <p className="ed-muted">The tasks of this stop could not be read just now. Reload in a moment, or see all of them in <Link href={CHARTROOM.href}>{CHARTROOM.label}</Link>.</p>}
          </section>
        </TitlePage>
        <SiteFooter />
      </>
    );
  }

  if (modeRaw !== "propose" && modeRaw !== "sources") {
    // Without its stop or its type a task is not told from another: then nothing was read.
    const read = loaded.contextualReady && !!typed;
    const blanks: Blank[] = [];
    const others: ChartroomWaypoint[] = [];
    for (const wp of waypoints ?? []) {
      const known = typed?.get(wp.id);
      if (wp.requestedVoyager || !(known ? isFree(known) : wp.status === "open")) continue;
      const kind = blankKind(known?.task_type);
      const blank = kind && blankOf(wp, kind);
      if (blank) blanks.push(blank);
      else if (wp.type !== "source" && wp.type !== "transcription") others.push(wp); // those are asked for in Sources
    }
    return (
      <>
        <SiteHeader />
        <ChartroomPage blanks={read ? blanks : null} others={read ? others : []} chosen={task} />
        <SiteFooter />
      </>
    );
  }

  const categoryRaw = [resolvedParams.category].flat()[0];
  const category = ALL_CATEGORIES.find((c) => c.id === categoryRaw) ?? ALL_CATEGORIES[0];
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow={<><Link href={CHARTROOM.href}>{CHARTROOM.label}</Link> / what you know</>}
        title={ROOM_META[modeRaw].title}
        dek={ROOM_META[modeRaw].dek}
      >
        <section id="chartroom" className="engraved">
          {modeRaw === "sources" ? (
            <ChartroomSources sourceNeeds={(waypoints ?? []).filter((wp) => wp.type === "source" || wp.type === "transcription")} />
          ) : (
            <>
              <div className="tv-tabs" role="tablist" aria-label="Contribution categories" style={{ marginBottom: 10 }}>
                {ALL_CATEGORIES.map((cat) => (
                  <Link
                    key={cat.id}
                    href={`/contribute?mode=propose${cat.id === "all" ? "" : `&category=${cat.id}`}#chartroom`}
                    role="tab"
                    aria-selected={category === cat}
                    className={category === cat ? "tv-tab tv-tab-on" : "tv-tab"}
                    style={{ textDecoration: "none" }}
                  >
                    {cat.label}
                  </Link>
                ))}
              </div>
              <p className="ed-muted" style={{ margin: "0 0 18px", fontSize: "0.86rem" }}>{category.description}</p>
              <ChartroomBoard initial={[]} category={category.id} mode="propose" />
            </>
          )}
        </section>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
