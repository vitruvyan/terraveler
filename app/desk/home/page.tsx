import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import SiteHeader from "@/components/SiteHeader";
import DeskRail from "@/components/desk/DeskRail";
import { DeskHomeView } from "@/components/desk/DeskHome";
import { readDeskHome } from "@/lib/deskHomeRead";
import "../editorial.css";

/* The proposed first page of the desk, on the desk's own records. It stands
   beside the current desk rather than in its place: /desk is unchanged, and
   this page only reads. The editor session is checked here, at the room. */

export const metadata: Metadata = {
  title: "Desk · Terraveler",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function DeskHomePage() {
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const data = await readDeskHome();
  const sources = data.decisions?.filter(d => d.kind === "source").length ?? 0;
  return <>
    <SiteHeader />
    <DeskRail active="desk" deskHref="/desk/home" waiting={{ desk: data.decisions?.length ?? 0, sources }}>
      <main className="dk-page">
        <p className="ec-meta">Preview of the new desk home, on live records. <a href="/desk">Open the current desk</a>.</p>
        <DeskHomeView data={data} />
      </main>
    </DeskRail>
  </>;
}
