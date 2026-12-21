import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import { deskHref, oldDeskAddress } from "@/lib/deskPlaces";
import LegacyDesk from "./LegacyDesk";

export const dynamic = "force-dynamic";
type Params = Record<string, string | string[] | undefined>;

/* The Desk's door. An address from the old index (?tab=…&sub=…) is sent to its
   new home, with whatever else it carried. A bare /desk from an editor opens
   Today. Anyone without an editor session stays here: this page owns sign-in,
   the return from Google and the standing check, and never sends back. */
export default async function DeskPage({ searchParams }: { searchParams: Promise<Params> }) {
  const query = await searchParams;
  const moved = oldDeskAddress("/desk", query);
  if (moved) redirect(moved);
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (auth.ok) redirect(deskHref("today"));
  return <LegacyDesk place="voyages" show="everything" />;
}
