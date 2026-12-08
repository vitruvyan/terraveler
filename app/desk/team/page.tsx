import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { AdminShell } from "@/components/desk/AdminNavigation";
import SiteHeader from "@/components/SiteHeader";
import AgentTeam from "@/components/desk/AgentTeam";
import "../editorial.css";

export const metadata: Metadata = {
  title: "Agent team · Terraveler",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function AgentTeamPage() {
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  /* The whole room is in the night register: the header, the index and the page. */
  return <div className="desk-night desk-room">
    <SiteHeader />
    <AdminShell active="team"><main>
      <AgentTeam />
    </main></AdminShell>
  </div>;
}
