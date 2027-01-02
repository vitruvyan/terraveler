import type { MetadataRoute } from "next";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import { CREW, SOLAR_SYSTEM } from "@/lib/nav";
import { rioStoryPath } from "@/lib/publishedStory";
import { ATLAS, voyageLogPath, voyageMapPath } from "@/lib/voyages";
import { dataApi } from "@/lib/deskAuth";
import { acceptedCovers } from "@/lib/readerMap";
import { PAINTED_WORLDS } from "@/lib/worlds";

export const revalidate = 3600;

const BASE = "https://www.terraveler.com";

/** Static pages + every published voyage (map view and its text log) + every painted world. Next
 *  serves this at /sitemap.xml automatically. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const story = rioStoryPath();
  const staticPages: MetadataRoute.Sitemap = [
    { url: BASE, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/voyages`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE}/about`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${BASE}/contribute`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${BASE}${CREW.href}`, changeFrequency: "daily", priority: 0.7 },
    { url: `${BASE}${SOLAR_SYSTEM.href}`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/connector`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${BASE}/support`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${BASE}/how-it-works`, changeFrequency: "monthly", priority: 0.6 },
    ...(story ? [{ url: `${BASE}${story}`, changeFrequency: "monthly" as const, priority: 0.6 }] : []),
    ...(mapDrawingEnabled() ? ["/worlds", "/worlds/draw"].map((p) => ({ url: `${BASE}${p}`, changeFrequency: "monthly" as const, priority: 0.6 })) : []),
    { url: `${BASE}/magna-carta`, changeFrequency: "monthly", priority: 0.4 },
  ];

  const voyagePages: MetadataRoute.Sitemap = ATLAS.flatMap((v) => [
    { url: `${BASE}${voyageMapPath(v.slug)}`, changeFrequency: "monthly" as const, priority: 0.85 },
    { url: `${BASE}${voyageLogPath(v.slug)}`, changeFrequency: "monthly" as const, priority: 0.8 },
  ]);

  const worldPages: MetadataRoute.Sitemap = PAINTED_WORLDS.map((w) => ({
    url: `${BASE}${w.href}`, changeFrequency: "weekly" as const, priority: 0.8,
  }));

  // While the site is being built the rest must stand without the database. Later an error keeps the list already served.
  const drawn = mapDrawingEnabled() ? await acceptedCovers(dataApi).catch((e) => { if (process.env.NEXT_PHASE === "phase-production-build") return []; throw e; }) : [];
  for (const { slug } of drawn) worldPages.push({ url: `${BASE}/world/${slug}`, changeFrequency: "monthly", priority: 0.7 });

  return [...staticPages, ...voyagePages, ...worldPages];
}
