import type { Metadata } from "next";
import SolarMapExperience from "@/components/SolarMapExperience";
import { SOLAR_SYSTEM } from "@/lib/nav";
import { solarDoors } from "@/lib/solar-doors";

// The voyages behind its doors change when the desk publishes: app/voyage/[slug].
export const revalidate = 300;

const description =
  "A map of the solar system on any day from 1800 to 2050: the planets, their moons and the stars where they stood. Touch one to read what it is and which voyages went there.";

export const metadata: Metadata = {
  title: SOLAR_SYSTEM.label,
  description,
  alternates: { canonical: SOLAR_SYSTEM.href },
  openGraph: { type: "website", url: SOLAR_SYSTEM.href, siteName: "Terraveler", title: SOLAR_SYSTEM.label, description },
};

export default async function SolarSystemPage() {
  return <SolarMapExperience doors={await solarDoors()} />;
}
