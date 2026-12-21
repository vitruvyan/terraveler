import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import VoyageRoom from "@/components/desk/VoyageRoom";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { logShow } from "@/lib/deskVoyage";
import { fixtureVoyage, fixtureVoyages, voyageViewOn } from "@/lib/deskVoyageFixture";
import { deskWaiting } from "@/lib/deskWaiting";
import "../../editorial.css";

/* One voyage as a ship's log. Switched on by DESK_VOYAGE_VIEW and fed by a
   typed fixture until the backend's voyage read exists; without the switch the
   address does not exist. Placing a fragment is worked out on the page from the
   fixture and saves nothing. The session is checked here. */

export const dynamic = "force-dynamic";
type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const log = voyageViewOn() ? fixtureVoyage((await params).slug) : null;
  return { title: `${log?.title ?? "Voyage"} · Desk · Terraveler`, robots: { index: false, follow: false } };
}

export default async function DeskVoyagePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Query> }) {
  if (!voyageViewOn()) notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const { slug } = await params;
  const log = fixtureVoyage(slug);
  if (!log) notFound();
  const show = logShow(one((await searchParams).show));
  const waiting = deskWaiting(await readDeskHome().catch(() => null));
  return <div className="desk-night desk-room">
    <VoyageRoom log={log} show={show} waiting={waiting} voyages={{ list: fixtureVoyages(), current: slug }} placing="fixture" />
  </div>;
}
