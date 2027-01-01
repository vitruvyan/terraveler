import type { Metadata } from "next";
import localFont from "next/font/local";
import { notFound } from "next/navigation";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import PaintedScroll from "@/components/world/PaintedScroll";
import ScrollLife from "@/components/world/ScrollLife";
import { completed, scrollData } from "@/lib/paintedMap";
import { WORLD_FILES } from "@/lib/worldFiles";
import { PAINTED_WORLDS, worldBySlug } from "@/lib/worlds";
import "../world.css";

/* The lettering of the painted worlds, and of nothing else on the site. */
const rotunda = localFont({
  src: "../../fonts/rotunda-infernale.woff2",
  variable: "--font-rotunda",
  display: "swap",
});

export const dynamicParams = false;
export const generateStaticParams = () => PAINTED_WORLDS.map(({ slug }) => ({ slug }));

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const world = worldBySlug((await params).slug);
  if (!world) return {};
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
  if (!WORLD_FILES[slug]) notFound();
  // A map the editor accepted since would take the place of ours here: completed({ ...WORLD_FILES[slug], map, pictures }).
  const files = completed(WORLD_FILES[slug]);
  return (
    <div className={rotunda.variable}>
      <SiteHeader />
      <PaintedScroll {...files} />
      <ScrollLife data={scrollData(files.map, files.staging, files.written)} />
      <SiteFooter />
    </div>
  );
}
