import Link from "next/link";
import Mark from "@/components/Mark";
import { ATLAS, CHARTROOM_ROOMS, CREW, MAGNA_CARTA, MENU, TAGLINE, type Destination } from "@/lib/nav";
import { DESK_EMAIL } from "@/lib/contact";

/* The colophon: the last page of a magazine, at the height of a footer.
 *
 * The tagline is the headline, and the sentence under it is the menu: it says
 * what the site is and its four words are doors. Whatever the menu holds that
 * the sentence does not name follows on one line, so a page added to lib/nav
 * turns up here without anyone remembering to add it. */
const FILL_A_BLANK = CHARTROOM_ROOMS[0];
const TOLD = new Set([ATLAS, CREW, MAGNA_CARTA, FILL_A_BLANK].map((d) => d.href));
const REST: Destination[] = MENU.filter((e) => !TOLD.has(e.href))
  .flatMap((e): Destination[] => e.items ?? [e])
  .filter((d) => !TOLD.has(d.href));

/** Full-width footer for editorial pages. Set in the night register whatever the page wears. */
export default function SiteFooter() {
  return (
    <footer className="site-footer2 desk-night">
      <div className="sf-inner">
        <Mark cut="display" className="sf-mark" />
        <p className="sf-head">{TAGLINE}</p>
        <p className="sf-told">
          Terraveler is an atlas you can <Link href={ATLAS.href}>explore</Link>, made by a crew you can{" "}
          <Link href={CREW.href}>watch</Link>, under <Link href={MAGNA_CARTA.href}>rules</Link> you can read. Where it
          is still blank, you can <Link href={FILL_A_BLANK.href} className="sf-whole">fill it in</Link>.
        </p>
        <nav className="sf-rest" aria-label="More pages">
          {REST.map((d) => (
            <Link key={d.href} href={d.href}>{d.label}</Link>
          ))}
          <a href={`mailto:${DESK_EMAIL}`}>Write to the desk</a>
        </nav>
        <div className="sf-base">
          <p>
            © {new Date().getFullYear()} Terraveler, a{" "}
            <a href="https://vitruvyan.com" target="_blank" rel="noreferrer">Vitruvyan EOOD</a> company. Text CC BY-SA,
            sources public domain or CC.
          </p>
          <nav className="sf-legal" aria-label="Legal">
            <Link href="/support">Support</Link>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/cookies">Cookies</Link>
            <Link href="/data-deletion">Data deletion</Link>
          </nav>
        </div>
      </div>
    </footer>
  );
}
