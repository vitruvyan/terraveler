import type { Metadata } from "next";
import Link from "next/link";
import TitlePage from "@/components/TitlePage";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import { ATLAS, CHARTROOM, HOW_IT_WORKS, ABOUT, MAGNA_CARTA } from "@/lib/nav";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
};

/** An address the atlas does not have. It says so in the site's own voice and
 *  keeps the header, so nobody is left on a blank page with no way back. */
export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow="Error 404"
        title="This page is not on the chart"
        dek="The address may be mistyped, or the page may have moved. Nothing is lost: the atlas is one step away."
        actions={[
          { href: ATLAS.href, label: "Browse the atlas" },
          { href: "/", label: "Go to the map", variant: "secondary" },
        ]}
      >
        <div className="ed-link-row">
          <Link href={HOW_IT_WORKS.href}>{HOW_IT_WORKS.label}</Link>
          <Link href={CHARTROOM.href}>{CHARTROOM.label}</Link>
          <Link href={MAGNA_CARTA.href}>{MAGNA_CARTA.label}</Link>
          <Link href={ABOUT.href}>{ABOUT.label}</Link>
        </div>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
