/* The specimen's own table of contents. One list, so a new chapter is added
   in one place rather than in four pages that then drift apart. */

const CHAPTERS = [
  { href: "/specimen", n: "i", label: "type" },
  { href: "/specimen/palette", n: "ii", label: "colour" },
  { href: "/specimen/mark", n: "iii", label: "mark" },
  { href: "/specimen/plates", n: "iv", label: "plates" },
  { href: "/specimen/phone", n: "v", label: "phone" },
  { href: "/specimen/illustration", n: "vi", label: "illustration" },
  { href: "/specimen/editorial", n: "vii", label: "review" },
  { href: "/specimen/album", n: "viii", label: "visual album" },
  { href: "/specimen/desk-home", n: "ix", label: "desk home" },
  { href: "/specimen/desk-crew", n: "x", label: "desk crew" },
  { href: "/specimen/desk-content", n: "xi", label: "desk content" },
  { href: "/specimen/desk-projects", n: "xii", label: "desk projects" },
  { href: "/specimen/desk-queue", n: "xiii", label: "desk queues" },
  { href: "/specimen/desk-sources", n: "xiv", label: "desk sources" },
  { href: "/specimen/desk-ledger", n: "xv", label: "desk ledger" },
  { href: "/specimen/desk-prompts", n: "xvi", label: "desk prompts" },
  { href: "/specimen/desk-people", n: "xvii", label: "desk people" },
  { href: "/specimen/desk-voyage", n: "xviii", label: "desk voyage" },
  { href: "/specimen/directions", n: "xix", label: "header directions" },
  { href: "/specimen/header", n: "xx", label: "header character" },
  { href: "/specimen/crew-inferno", n: "xxi", label: "crew in the Inferno" },
];

export default function Chapters({ current }: { current: string }) {
  return (
    <nav className="spec-chapters">
      {CHAPTERS.map((c) => (
        <a
          key={c.href}
          className="spec-chapter"
          href={c.href}
          aria-current={c.href === current ? "page" : undefined}
        >
          {c.n} &middot; {c.label}
        </a>
      ))}
      <a className="spec-chapter spec-chapter-out" href="/desk">
        &larr; the desk
      </a>
    </nav>
  );
}
