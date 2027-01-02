import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SaturnTourExperience from "@/components/SaturnTourExperience";

export const metadata: Metadata = {
  title: "Cassini at Saturn, a prototype",
  robots: { index: false, follow: false },
};

/** To be looked at on a preview and on a dev server. The live site has no
 *  Cassini voyage for it to belong to, so there it does not exist. */
export default function CassiniPrototypePage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <SaturnTourExperience />;
}
