import type { Metadata } from "next";
import VoyageExperience from "@/components/VoyageExperience";
import SpaceVoyageExperience from "@/components/SpaceVoyageExperience";
import { resolveRender, voyagePath } from "@/lib/voyages";
import { featuredVoyage } from "@/lib/featured";
import VoyageAddress from "@/components/map/VoyageAddress";
import WelcomeCartouche from "@/components/WelcomeCartouche";
import { getVoyageBundle } from "@/lib/data";
import { CREW } from "@/lib/nav";
import { rioStoryPath } from "@/lib/publishedStory";
import { voyageJsonLd, voyageMetadata } from "@/lib/seo";
import type { Waypoint, SpaceWaypoint } from "@/lib/types";

// Editorial content: it changes when the desk publishes, not per request.
// Served from Vercel's edge and regenerated in the background, which is also
// what makes it resilient — if the backend is unreachable at revalidation
// time the last good page keeps being served instead of erroring.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  /* The same voyage the page shows — the featured one — so the description,
     the share card and the JSON-LD below all speak of what is on the map. */
  const slug = featuredVoyage();
  const { voyage, navigator } = await getVoyageBundle(slug);
  const m = voyageMetadata(slug, voyage, navigator);
  // The homepage keeps the site title and its own address.
  return {
    ...m,
    title: "Terraveler — History, mapped by humans and agents.",
    alternates: { canonical: "/" },
    openGraph: { ...m.openGraph, url: "/" },
  };
}

export default async function Home() {
  // This week's featured voyage — see lib/featured.ts.
  const slug = featuredVoyage();

  const { navigator, voyage, waypoints } = await getVoyageBundle(slug);
  const render = resolveRender(voyage);

  return (
    <>
      {render === "orbital" ? (
        <SpaceVoyageExperience
          navigator={navigator}
          voyage={voyage}
          waypoints={waypoints as SpaceWaypoint[]}
        />
      ) : (
        <VoyageExperience
          navigator={navigator}
          voyage={voyage}
          waypoints={waypoints as Waypoint[]}
          body={voyage.body ?? "earth"}
        />
      )}
      <VoyageAddress path={voyagePath(slug)} />
      <WelcomeCartouche story={rioStoryPath() && CREW.href} />
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(voyageJsonLd(slug, voyage, navigator, waypoints.length)),
        }}
      />
    </>
  );
}
