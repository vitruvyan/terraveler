import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import DeskRail from "@/components/desk/DeskRail";
import WorldVersions from "@/components/desk/WorldVersions";
import { COOKIE, dataApi, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { deskWaiting } from "@/lib/deskWaiting";
import { readMapDelivery } from "@/lib/mapDeliveries";
import { worldFaults } from "@/lib/worldPage";
import { LINKED_WORLDS, worldsLinked, worldsRepo } from "@/lib/worldRepo";
import { readWorldDesk } from "@/lib/worldSync";
import { worldBySlug } from "@/lib/worlds";
import "../../editorial.css";

/* A world painted in our repository: what readers see, what waits, what went
   wrong, and the way back to an earlier map. */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "A shared world · Desk · Terraveler", robots: { index: false, follow: false } };

export default async function DeskWorldPage({ params }: { params: Promise<{ world: string }> }) {
  const { world } = await params;
  if (!worldsLinked() || !LINKED_WORLDS.includes(world)) notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");
  const [desk, home] = await Promise.all([readWorldDesk(world, dataApi).then(async (d) => {
    // A later version of the site may have stopped fitting the map that was accepted.
    const live = d.versions[0] && await readMapDelivery(d.versions[0].delivery_id, dataApi);
    return { ...d, faults: live ? worldFaults(live) : [] };
  }).catch(() => null), readDeskHome().catch(() => null)]);
  return <div className="desk-night desk-room">
    <DeskRail active="today" waiting={deskWaiting(home)}>
      {desk ? <WorldVersions world={world} title={worldBySlug(world)?.title ?? world} repo={worldsRepo()} desk={desk} faults={desk.faults} />
        : <main className="mj"><h1 className="mj-title">This world could not be read</h1><p className="mj-lede">The Desk could not reach its records. Nothing was changed. Load the page again in a moment.</p></main>}
    </DeskRail>
  </div>;
}
