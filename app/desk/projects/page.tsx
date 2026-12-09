import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { AdminShell } from "@/components/desk/AdminNavigation";
import SiteHeader from "@/components/SiteHeader";
import EditorialProjects from "@/components/desk/EditorialProjects";
import "../editorial.css";

export const metadata: Metadata = { title: "Editorial projects · Terraveler", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function EditorialProjectsPage() {
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");
  /* The whole room is in the night register: the header, the index and the page. */
  return <div className="desk-night desk-room"><SiteHeader /><AdminShell active="projects"><main><EditorialProjects /></main></AdminShell></div>;
}
