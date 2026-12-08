import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import SiteHeader from "@/components/SiteHeader";
import DeskRail from "@/components/desk/DeskRail";
import { DeskHomeView } from "@/components/desk/DeskHome";
import { readDeskHome } from "@/lib/deskHomeRead";
import "../editorial.css";

/* The first page of the desk, on the desk's own records. It only reads. The
   editor session is checked here, at the room; without one the visitor is
   sent to a section of the desk, which owns sign-in and never sends back here. */

export const metadata: Metadata = {
  title: "Desk · Terraveler",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function DeskHomePage() {
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk?tab=workspace");

  const data = await readDeskHome();
  const sources = data.decisions?.filter(d => d.kind === "source").length ?? 0;
  /* The whole room is in the night register: the header, the index and the page. */
  return <div className="desk-night desk-room">
    <SiteHeader />
    <DeskRail active="desk" current="/desk/home" waiting={{ desk: data.decisions?.length ?? 0, sources }}>
      <main>
        <DeskHomeView data={data} />
      </main>
    </DeskRail>
  </div>;
}
