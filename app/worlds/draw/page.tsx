import fs from "node:fs";
import path from "node:path";
import { marked } from "marked";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import StopLayers from "@/components/worlds/StopLayers";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import "../worlds.css";

export const metadata: Metadata = {
  title: "Draw a map of an imaginary world",
  description: "What to deliver, how large, whose it is and how we judge it: the guide for drawing the map of an imaginary world.",
};

const html = (md: string) => String(marked.parse(md)).replace(/<table>/g, '<div class="iw-table" tabindex="0"><table>').replace(/<\/table>/g, "</table></div>");

/** docs/DRAW_A_MAP.md is the one text: an agent reads the same file through get_map_guide. */
export default function DrawAMap() {
  if (!mapDrawingEnabled()) notFound();
  const [head, ...sections] = fs.readFileSync(path.join(process.cwd(), "docs", "DRAW_A_MAP.md"), "utf8").split(/^## /m);
  const [title, ...lead] = head.replace(/^# /, "").split("\n");
  return (
    <>
      <SiteHeader />
      <main className="iw">
        <div className="iw-in">
          <header className="iw-lead">
            <h1>{title}</h1>
            <div dangerouslySetInnerHTML={{ __html: html(lead.join("\n")) }} />
          </header>
          {sections.map((s) => {
            const [name, ...body] = s.split("\n");
            return (
              <Fragment key={name}>
                <section className="iw-rule">
                  <h2>{name}</h2>
                  <div dangerouslySetInnerHTML={{ __html: html(body.join("\n")) }} />
                </section>
                {name === "What you deliver" && <StopLayers />}
              </Fragment>
            );
          })}
          <p className="iw-foot">
            <Link className="iw-go" href="/contribute?mode=propose&kind=world">Propose a world</Link>
            <Link className="iw-go is-quiet" href="/worlds">Back to the worlds</Link>
          </p>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
