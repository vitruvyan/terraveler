import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import DeskRail from "@/components/desk/DeskRail";
import { NewVoyagesView } from "@/components/desk/VoyageLog";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { NEW_VOYAGES } from "@/lib/deskPlaces";
import { fixtureUnbound, fixtureVoyages, voyageViewOn } from "@/lib/deskVoyageFixture";
import { deskWaiting } from "@/lib/deskWaiting";
import "../../editorial.css";

/* Ideas that belong to no voyage yet. Same switch and same fixture as the
   voyage pages; it only reads. */

export const metadata: Metadata = { title: "New voyages · Desk · Terraveler", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function DeskNewVoyagesPage() {
  if (!voyageViewOn()) notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const waiting = deskWaiting(await readDeskHome().catch(() => null));
  return <div className="desk-night desk-room">
    <DeskRail active="voyages" waiting={waiting} voyages={{ list: fixtureVoyages(), current: NEW_VOYAGES }}>
      <NewVoyagesView ideas={fixtureUnbound()} />
    </DeskRail>
  </div>;
}
