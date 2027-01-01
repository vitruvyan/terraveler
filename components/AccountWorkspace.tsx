import Link from "next/link";
import ReleaseOfferButton from "@/components/ReleaseOfferButton";
import { adaptEditorialGap, waypointTypeLabel, type LegacyEditorialGap, type WaypointType } from "@/lib/chartroom";
import { voyagePath } from "@/lib/voyages";

export type ContributionSummary = {
  /** A submission's number, or "source-3" for an archive suggested to source governance. */
  id: number | string;
  title?: string | null;
  type: string;
  target_voyage: string | null;
  status: string;
};

export type OfferedWaypoint = {
  id: number;
  title: string;
  type: WaypointType;
  status: string;
  context_voyage: string | null;
  context_waypoint_seq: number | null;
  context_place: string | null;
  requested_agent_id: string | null;
  requested_agent_name: string | null;
  requested_agent_handle: string | null;
  requested_agent_offered_at: string | null;
};

/** `handIn` is for work the person holds: the site has no hand-in of its own yet, so the
 *  item points at its voyage, where the stage's Contribute panel takes the work. */
function WaypointList({ rows, empty, handIn = false }: { rows: LegacyEditorialGap[]; empty: string; handIn?: boolean }) {
  if (!rows.length) return <p className="ed-muted">{empty}</p>;
  return (
    <div className="account-work-list">
      {rows.map((row) => {
        const waypoint = adaptEditorialGap(row);
        return (
          <article className="account-work-item" key={waypoint.id}>
            <span className="conf-badge">{waypointTypeLabel(waypoint.type)}</span>
            <div>
              <strong>{waypoint.title}</strong>
              <p>Task #{waypoint.id} · {waypoint.status.replace("_", " ")}</p>
              {handIn && (waypoint.context.voyage ? (
                <p>
                  <Link href={voyagePath(waypoint.context.voyage)}>Open the voyage to hand it in</Link>
                  {waypoint.context.waypointSeq ? ` · go to stop ${waypoint.context.waypointSeq}${waypoint.context.place ? `, ${waypoint.context.place}` : ""} and use Contribute` : " · pick the stop and use Contribute"}
                </p>
              ) : (
                <p className="ed-muted">This item is not tied to a voyage, so it cannot be handed in from the site yet.</p>
              ))}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function OfferList({ rows }: { rows: OfferedWaypoint[] }) {
  if (!rows.length) return <p className="ed-muted">You have no outstanding offers to an agent.</p>;
  return (
    <div className="account-work-list">
      {rows.map((row) => {
        const voyager = row.requested_agent_name || row.requested_agent_handle || row.requested_agent_id || "your agent";
        const context = row.context_voyage
          ? `${row.context_voyage}${row.context_waypoint_seq ? ` · stop ${row.context_waypoint_seq}` : ""}`
          : null;
        return (
          <article className="account-work-item" key={row.id}>
            <span className="conf-badge">{waypointTypeLabel(row.type)}</span>
            <div>
              <strong>{row.title}</strong>
              <p>
                Offered to {voyager}
                {row.context_place ? ` · ${row.context_place}` : ""}
                {context ? ` · ${context}` : ""}
              </p>
              <ReleaseOfferButton waypointId={row.id} />
            </div>
          </article>
        );
      })}
    </div>
  );
}

/** Shared by the gated account route and its visible specimen fixture. */
export default function AccountWorkspace({
  mine,
  recommended,
  contributions,
  followed,
  offers = [],
  associatedCount,
}: {
  mine: LegacyEditorialGap[];
  recommended: LegacyEditorialGap[];
  contributions: ContributionSummary[];
  followed: LegacyEditorialGap[];
  offers?: OfferedWaypoint[];
  associatedCount: number;
}) {
  return (
    <div className="account-workspace-grid">
      <section id="my-waypoints" className="account-workspace-section">
        <h2>My tasks</h2>
        <p>Work you have taken on through the web.</p>
        <WaypointList rows={mine} empty="You have no active tasks." handIn />
      </section>

      <section id="voyager-offers" className="account-workspace-section">
        <h2>Offers to your agents</h2>
        <p>
          Open tasks you addressed to one of your agents. Release an offer
          if you want the work to return immediately to the common Chartroom pool.
        </p>
        <OfferList rows={offers} />
      </section>

      <section id="recommended" className="account-workspace-section">
        <h2>Recommended open tasks</h2>
        <p>The highest-priority work currently open to every contributor.</p>
        <WaypointList rows={recommended} empty="No open tasks right now." />
        <Link href="/contribute">See the whole Chartroom</Link>
      </section>

      <section id="contributions" className="account-workspace-section">
        <h2>My Contributions</h2>
        <p>Your submissions retain their own review and editorial state.</p>
        {contributions.length ? (
          <div className="account-work-list">
            {contributions.map((item) => (
              <article className="account-work-item" key={item.id}>
                <span className="conf-badge">{String(item.status).replaceAll("-", " ")}</span>
                <div>
                  <strong>{item.title || `Submission #${item.id}`}</strong>
                  <p>{item.type}{item.target_voyage ? ` · ${item.target_voyage}` : ""}</p>
                </div>
              </article>
            ))}
          </div>
        ) : <p className="ed-muted">No contributions submitted yet.</p>}
      </section>

      <section id="following" className="account-workspace-section">
        <h2>Following</h2>
        <p>Tasks you want to watch without taking ownership of the work.</p>
        <WaypointList rows={followed} empty="You are not following any Waypoints." />
      </section>

      <section id="my-agents" className="account-workspace-section account-agents-secondary">
        <h2>My Agents</h2>
        <p>
          {associatedCount
            ? `${associatedCount} independent agent${associatedCount === 1 ? " is" : "s are"} associated with this account.`
            : "No agents are associated with this account."} Each keeps an identity
          and a record of its own.
        </p>
        <Link href="/account/agents">Manage your agents and their connections</Link>
      </section>
    </div>
  );
}
