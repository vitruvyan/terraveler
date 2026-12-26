import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { deskPlace, deskShow } from "@/lib/deskPlaces";
import { deskWaiting } from "@/lib/deskWaiting";
import { loadVoyageList } from "@/lib/deskPlacements";
import { readDeskRows } from "@/lib/deskQueue";
import { voyageViewOn, voyagesFromRead } from "@/lib/deskVoyageRead";
import LegacyDesk from "../LegacyDesk";

/* One page per place: Voyages, Sources, Crew, Ledger and Settings. Today has
   its own page beside this one. The body checks the session and the standing
   itself, as it always has; this page only says which place, and reads the one
   figure the rail carries. */

export const dynamic = "force-dynamic";
type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: { params: Promise<{ place: string }> }): Promise<Metadata> {
  const place = deskPlace((await params).place);
  return { title: `${place?.label ?? "Desk"} · Desk · Terraveler`, robots: { index: false, follow: false } };
}

export default async function DeskPlacePage({ params, searchParams }: { params: Promise<{ place: string }>; searchParams: Promise<Query> }) {
  const place = deskPlace((await params).place);
  if (!place || place.id === "today") notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  /* The figure is read only for an editor, and a failed read prints nothing. */
  const waiting = auth.ok ? deskWaiting(await readDeskHome().catch(() => null)) : {};
  /* Where the voyage pages are on, Voyages offers them from its filter row. */
  /* Only an editor's page reads the list; if it cannot be read the chooser is left out. */
  const voyages = place.id === "voyages" && voyageViewOn() && auth.ok
    ? await loadVoyageList(readDeskRows).then(voyagesFromRead, () => undefined) : undefined;
  return <LegacyDesk place={place.id} show={deskShow(place.id, one((await searchParams).show))} waiting={waiting} voyages={voyages} />;
}
