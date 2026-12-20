import { redirect } from "next/navigation";
import { oldDeskAddress } from "@/lib/deskPlaces";

type Params = Record<string, string | string[] | undefined>;
export const dynamic = "force-dynamic";

/* Projects are work under way on a voyage, and are listed there. The old address still arrives, with whatever it carried. */
export default async function DeskProjectsRedirect({ searchParams }: { searchParams: Promise<Params> }) {
  redirect(oldDeskAddress("/desk/projects", await searchParams)!);
}
