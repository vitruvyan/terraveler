import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import DeskRail from "@/components/desk/DeskRail";
import { DeskHomeView } from "@/components/desk/DeskHome";
import { readDeskHome } from "@/lib/deskHomeRead";
import { deskWaiting } from "@/lib/deskWaiting";
import "../editorial.css";

/* The first page of the desk, on the desk's own records. It only reads. The
   editor session is checked here, at the room; without one the visitor is
   sent to the Desk's door, which owns sign-in and never sends back here. */

export const metadata: Metadata = {
  title: "Today · Desk · Terraveler",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function DeskHomePage() {
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const data = await readDeskHome();
  /* The whole room is in the night register: the bar, the rail and the page. */
  return <div className="desk-night desk-room">
    <DeskRail active="today" waiting={deskWaiting(data)}>
      <main>
        <DeskHomeView data={data} />
      </main>
    </DeskRail>
  </div>;
}
