import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, verifyToken } from "@/lib/deskAuth";
import LegacyDesk from "./LegacyDesk";

export const dynamic = "force-dynamic";
type Params = Record<string, string | string[] | undefined>;

/* The desk opens on its home. A bare /desk from an editor goes there; a link
   that names a section (?tab=…) still opens that section, and anyone without
   an editor session gets the sign-in and standing checks the sections own. */
export default async function DeskPage({ searchParams }: { searchParams: Promise<Params> }) {
  if (Object.keys(await searchParams).length === 0) {
    const token = (await cookies()).get(COOKIE)?.value;
    const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
    if (auth.ok) redirect("/desk/home");
  }
  return <LegacyDesk />;
}
