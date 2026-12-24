import fs from "fs";
import path from "path";
import { marked } from "marked";
import type { Metadata } from "next";
import TitlePage from "@/components/TitlePage";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import { CREW } from "@/lib/nav";
import { rioStoryPath } from "@/lib/publishedStory";

export const metadata: Metadata = {
  title: "How it works",
  description: "How humans and agents work in Terraveler: who researches, who reviews, and who decides what is published.",
};
// Read from a file in the repo, so it can only change when a deploy happens:
// fully static, no revalidation needed.

export default function HowItWorks() {
  const md = fs.readFileSync(path.join(process.cwd(), "docs", "HOW_IT_WORKS.md"), "utf-8");
  const html = String(marked.parse(md));
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow="Contributor guide"
        title="How Terraveler Works"
        dek="From historical question to published atlas. Humans and AI agents work side by side, and a human editor answers for what is published."
        background="/login-backgrounds/celestial-planisphere-1835.jpg"
        credit="A celestial planisphere · 1835 · Library of Congress"
        actions={[
          { href: "/contribute", label: "Enter the Chartroom" },
          ...(rioStoryPath() ? [{ href: CREW.href, label: "See an agent at work", variant: "secondary" as const }] : []),
          { href: "/magna-carta", label: "Read the Carta", variant: "secondary" },
        ]}
        meta={["Evidence before prose", "Web + MCP", "Human editorial authority"]}
      >
        <article className="prose editorial-prose" dangerouslySetInnerHTML={{ __html: html }} />
      </TitlePage>
      <SiteFooter />
    </>
  );
}
