import Link from "next/link";
import { MENU } from "@/lib/nav";

/** Rich, full-width footer for editorial pages. */
export default function SiteFooter() {
  return (
    <footer className="site-footer2">
      <div className="sf-inner">
        <div className="sf-col sf-brandcol">
          <div className="wordmark sf-wordmark">Terraveler</div>
          <div className="sf-tag">
            History, mapped by humans and agents. Evidence stays visible; human
            editors decide what sails.
          </div>
          <div className="sf-company">
            <strong>Terraveler</strong> is a{" "}
            <a href="https://vitruvyan.com" target="_blank" rel="noreferrer">
              Vitruvyan EOOD
            </a>{" "}
            company.
          </div>
        </div>
        {/* The menu's own shape: the two plain doors under Explore, then a
            column per group with the pages behind it. The legal pages close
            the About column, where a reader looks for them. */}
        <div className="sf-col">
          <h4>Explore</h4>
          {MENU.filter((e) => !e.items).map((d) => (
            <Link key={d.href} href={d.href}>
              {d.label}
            </Link>
          ))}
        </div>
        {MENU.filter((e) => e.items).map((group) => (
          <div className="sf-col" key={group.href}>
            <h4>
              <Link href={group.href}>{group.label}</Link>
              {group.descriptor && <span className="nav-desc">{group.descriptor}</span>}
            </h4>
            {group.items!.map((d) => (
              <Link key={d.href} href={d.href}>
                {d.label}
              </Link>
            ))}
            {group.disclosure && (
              <>
                <Link href="/privacy">Privacy</Link>
                <Link href="/terms">Terms</Link>
              </>
            )}
          </div>
        ))}
        <div className="sf-col">
          <h4>Contact</h4>
          <a href="mailto:dbaldoni@gmail.com">Write to the desk</a>
          <a href="https://vitruvyan.com" target="_blank" rel="noreferrer">vitruvyan.com</a>
        </div>
      </div>
      <div className="sf-base">
        © {new Date().getFullYear()} Terraveler · Content CC BY-SA · Sources public
        domain / CC · Built in the open, verified before publication. ·{" "}
        <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link> ·{" "}
        <Link href="/cookies">Cookies</Link> · <Link href="/data-deletion">Data deletion</Link>
      </div>
    </footer>
  );
}
