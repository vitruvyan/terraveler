import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import DeskRail from "@/components/desk/DeskRail";
import VoyageRoom from "@/components/desk/VoyageRoom";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { loadVoyageDetail, loadVoyageList } from "@/lib/deskPlacements";
import { readDeskRows } from "@/lib/deskQueue";
import { logShow } from "@/lib/deskVoyage";
import { logFromRead, placementsInstalled, voyageViewOn, voyagesFromRead } from "@/lib/deskVoyageRead";
import { deskWaiting } from "@/lib/deskWaiting";
import "../../editorial.css";
import "@/components/desk/VoyageLog.css";

/* One voyage as a ship's log. Switched on by DESK_VOYAGE_VIEW; without the
   switch the address does not exist. The log is the backend's voyage read
   (lib/deskPlacements, the same the API serves), and the editor's decisions go
   to the backend's verdict. Where the placements migration is missing the page
   only reads, and says so. The session is checked here, before anything is read. */

export const dynamic = "force-dynamic";
type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const SLUG = /^[a-z0-9][a-z0-9-]{0,98}$/;

export const metadata: Metadata = { title: "Voyage · Desk · Terraveler", robots: { index: false, follow: false } };

export default async function DeskVoyagePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Query> }) {
  if (!voyageViewOn()) notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const show = logShow(one((await searchParams).show));
  const [detail, list, home] = await Promise.all([
    loadVoyageDetail(readDeskRows, slug).then((voyage) => ({ voyage, failed: false }), () => ({ voyage: null, failed: true })),
    loadVoyageList(readDeskRows).then(voyagesFromRead, () => []),
    readDeskHome().catch(() => null),
  ]);
  if (!detail.voyage && !detail.failed) notFound();
  const waiting = deskWaiting(home);
  const voyages = { list, current: slug };
  if (!detail.voyage) {
    return <div className="desk-night desk-room">
      <DeskRail active="voyages" show={show} waiting={waiting} voyages={voyages}>
        <main className="vlog">
          <header className="vlog-head"><div><p className="vlog-meta">{slug}</p><h1 className="vlog-title">This voyage could not be read</h1></div></header>
          <p className="vlog-lede">The Desk could not reach the data plane, so nothing is shown and nothing was changed. Load the page again in a moment.</p>
        </main>
      </DeskRail>
    </div>;
  }
  return <div className="desk-night desk-room">
    <VoyageRoom log={logFromRead(detail.voyage)} show={show} waiting={waiting} voyages={voyages}
      placing={placementsInstalled(detail.voyage.missing) ? "live" : undefined} />
  </div>;
}
