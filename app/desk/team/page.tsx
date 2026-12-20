import { redirect } from "next/navigation";
import { oldDeskAddress } from "@/lib/deskPlaces";

type Params = Record<string, string | string[] | undefined>;
export const dynamic = "force-dynamic";

/* The ship's own agents are the first filter of Crew. The old address still arrives, with whatever it carried. */
export default async function DeskTeamRedirect({ searchParams }: { searchParams: Promise<Params> }) {
  redirect(oldDeskAddress("/desk/team", await searchParams)!);
}
