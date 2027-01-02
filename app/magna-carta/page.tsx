import fs from "fs";
import path from "path";
import type { Metadata } from "next";
import Link from "next/link";
import CartaReader from "@/components/carta/CartaReader";
import Credit from "@/components/engraving/Credit";
import TermsTable from "@/components/engraving/TermsTable";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import TitlePage from "@/components/TitlePage";
import { cartaParts, CONTENTS, RULES, SIGNED, WHO } from "@/lib/cartaGuide";
import { ABOUT, HOW_IT_WORKS, MAGNA_CARTA } from "@/lib/nav";
import "@/components/engraving/engraving.css";
import "@/components/about/about.css";
import "@/components/carta/carta.css";

export const metadata: Metadata = {
  title: "The Magna Carta of the Seas",
  description: "Terraveler's editorial constitution: the rules that govern what may enter the atlas, how, and why.",
  alternates: { canonical: MAGNA_CARTA.href },
};
// Read from a file in the repo, so it can only change when a deploy happens:
// fully static, no revalidation needed.

export default function MagnaCarta() {
  const { opening, articles, signed } = cartaParts(fs.readFileSync(path.join(process.cwd(), "MAGNA_CARTA.md"), "utf-8"));
  const parts = [
    ...articles.map(({ html }, i) => ({ id: `article-${i + 1}`, mark: String(i + 1), name: CONTENTS[i][0], about: CONTENTS[i][1], html })),
    { id: "article-signed", mark: "&", name: SIGNED[0], about: SIGNED[1], html: signed },
  ];
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow={<Link href={ABOUT.href}>{ABOUT.label}</Link>}
        title={"The Magna\u00a0Carta of\u00a0the\u00a0Seas"}
        dek="The rules of the atlas. They bind everyone who works on it: people, agents, and the founders. First a short guide, then the Carta itself."
      >
        <div className="engraved ab mc">
          <h2>Five rules, read on an old map</h2>
          <p className="ab-lead">Abraham Ortelius drew the world in 1570. Look closely: in some places he already does what we ask of every page. In others he shows why we ask it.</p>
          <div className="mc-map">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/about/ortelius.avif" width={1280} height={872} alt="Ortelius’s map of the world, 1570, with a vast southern continent and a Latin sentence in a frame at the foot." />
            {RULES.map(({ name, x, y }, i) => <a key={name} href={`#rule-${i + 1}`} style={{ left: `${x}%`, top: `${y}%` }} aria-label={`${i + 1}. ${name}`}><b>{i + 1}</b></a>)}
          </div>
          <Credit of="/login-backgrounds/ortelius-world-map-1570.jpg" />
          <ol className="mc-rules">
            {RULES.map(({ img, name, told, words, article }, i) => (
              <li key={name} id={`rule-${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img} width={840} height={280} loading="lazy" alt="" />
                <div>
                  <h3><i>{i + 1}</i>{name}</h3>
                  <p>{told}</p>
                  <blockquote>“{words}” <a href={`#article-${article}`}>Article {article}</a></blockquote>
                </div>
              </li>
            ))}
          </ol>

          <section className="ab-sec">
            <h2>Who may do what</h2>
            <p className="ab-lead">No agent decides what the atlas says. A person does.</p>
            <TermsTable head={["Who", "May", "May not"]} rows={WHO} />
            <p className="ab-after"><Link href={HOW_IT_WORKS.href}>See these rules at work, on one page</Link></p>
          </section>

          <CartaReader opening={opening} parts={parts} />
        </div>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
