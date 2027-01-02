import type { Metadata } from "next";
import localFont from "next/font/local";
import { notFound } from "next/navigation";
import { cache } from "react";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import PaintedScroll from "@/components/world/PaintedScroll";
import ScrollLife from "@/components/world/ScrollLife";
import { scrollData } from "@/lib/paintedMap";
import { dataApi } from "@/lib/deskAuth";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import ReaderMapPage from "@/components/worlds/ReaderMapPage";
import { acceptedMap, openingLine } from "@/lib/readerMap";
import { worldOnPage } from "@/lib/worldPage";
import { PAINTED_WORLDS, worldBySlug } from "@/lib/worlds";
import "../world.css";

/* The lettering of the painted worlds, and of nothing else on the site. */
const rotunda = localFont({
  src: "../../fonts/rotunda-infernale.woff2",
  variable: "--font-rotunda",
  display: "swap",
});

/* No `dynamicParams = false` here: with it, Next 15 answers 404 once revalidatePath has been called on the page. An
   unknown world is refused by notFound() below. */
/** A new map is announced at once (lib/worldSync.ts); this is for the signal that did not arrive. */
export const revalidate = 600;
export const generateStaticParams = () => PAINTED_WORLDS.map(({ slug }) => ({ slug }));

/** A map somebody else drew, in the neutral frame every style must live in. */
const drawn = cache(async (slug: string) => mapDrawingEnabled() ? acceptedMap(slug, dataApi) : null);

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params, world = worldBySlug(slug);
  if (!world) {
    const map = await drawn(slug);
    if (!map) return {};
    const title = `${map.title}, an imagined voyage`, description = openingLine(map), first = map.sheet ?? map.stops[0].picture!;
    return { title, description, alternates: { canonical: `/world/${slug}` },
      openGraph: { type: "website", url: `/world/${slug}`, siteName: "Terraveler", title, description, images: [{ url: first.src, alt: first.alt }] } };
  }
  // Carta §1: an imagined voyage says so wherever it appears, a shared link included.
  const title = `${world.title}, an imagined voyage`;
  return {
    title,
    description: world.blurb,
    alternates: { canonical: world.href },
    openGraph: { type: "website", url: world.href, siteName: "Terraveler", title, description: world.blurb, images: [world.card] },
    twitter: { card: "summary_large_image", title, description: world.blurb, images: [world.card.url] },
  };
}

export default async function WorldPage({ params }: Props) {
  const { slug } = await params;
  if (!worldBySlug(slug)) {
    const map = await drawn(slug);
    if (!map) notFound();
    return <><SiteHeader /><ReaderMapPage map={map} /><SiteFooter /></>;
  }
  const files = await worldOnPage(slug, dataApi);
  if (!files) notFound();
  return (
    <div className={rotunda.variable}>
      <SiteHeader />
      <PaintedScroll {...files} />
      <ScrollLife data={scrollData(files.map, files.staging, files.written)} />
      <SiteFooter />
    </div>
  );
}
