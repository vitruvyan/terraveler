"use client";

import { useEffect, useState } from "react";
import localFont from "next/font/local";
import Icon from "@/components/Icon";
import { useEscape } from "@/lib/escape";
import Mark from "@/components/Mark";
import Ornament from "@/components/Ornament";
import { outline } from "@/components/orrery/balloons";
import { useLayoutMode } from "@/lib/layout";

const SEEN_KEY = "tv-welcome-seen";
const ALWAYS_KEY = "tv-welcome-always";

/* The balloon's own face, as on the page the balloon leads to. Not preloaded:
   the invitation is made once, and whoever comes back should not pay for it. */
const balloon = localFont({
  src: "../app/fonts/shantell-balloon.woff2",
  weight: "480",
  variable: "--font-balloon",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});

/* The same hand-cut balloon as the scene's, drawn once for each arrangement:
   over the guest's head where there is height, beside it on a phone. */
const BALLOONS = {
  wide: { words: "I found a map for Rio. Want to see how?", w: 228, h: 66, tail: [150, 98] },
  phone: { words: "I found a map for Rio!", w: 200, h: 42, tail: [226, 32] },
} as const;

/** The guest of the crew's orrery, leaning out of the invitation. A picture of
 *  the third door and a larger place to press it, so it stays out of the tab
 *  order and is not read out: the door beside it says the same in words. */
function Guest({ href, onOpen }: { href: string; onOpen: () => void }) {
  const { words, w, h, tail } = BALLOONS[useLayoutMode()];
  return (
    <a className={`welcome-guest ${balloon.variable}`} href={href} onClick={onOpen} tabIndex={-1} aria-hidden="true">
      <span className="welcome-balloon">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
          <path d={outline(w, h, tail[0], tail[1])} />
        </svg>
        <span>{words}</span>
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/orrery/guest.webp" alt="" width={308} height={600} />
    </a>
  );
}

/** `story` is where a visiting agent can be seen at work, while there is a story to tell. */
export default function WelcomeCartouche({ story }: { story?: string }) {
  const [open, setOpen] = useState(false);
  const [atlasOpen, setAtlasOpen] = useState(false);
  const [alwaysShow, setAlwaysShow] = useState(false);

  useEffect(() => {
    const on = (e: Event) => setAtlasOpen(Boolean((e as CustomEvent).detail));
    window.addEventListener("tv:atlas", on);
    return () => window.removeEventListener("tv:atlas", on);
  }, []);

  useEffect(() => {
    try {
      // An invitation is made once. It returns on every visit only for the
      // person who asked for that; absent means never asked.
      const always = localStorage.getItem(ALWAYS_KEY) === "1";
      const seen = localStorage.getItem(SEEN_KEY) === "1";
      setAlwaysShow(always);
      if (!always && seen) return;
    } catch {}

    const t = setTimeout(() => setOpen(true), 450);
    return () => clearTimeout(t);
  }, []);

  const rememberSeen = () => {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {}
  };

  const dismiss = () => {
    rememberSeen();
    setOpen(false);
  };

  const toggleAlways = (checked: boolean) => {
    setAlwaysShow(checked);
    try {
      localStorage.setItem(ALWAYS_KEY, checked ? "1" : "0");
    } catch {}
  };

  /* Escape goes through the shared stack. With a listener of its own the
     invitation lost the key to any panel opened under it, though it stands
     above them all (z-index 45): it is on the menus' layer. */
  useEscape(open && !atlasOpen, dismiss, 2);

  if (!open || atlasOpen) return null;

  return (
    <aside className="welcome-cart" role="dialog" aria-modal="false" aria-label="Welcome to Terraveler">
      <button type="button" className="welcome-x" aria-label="Close invitation" title="Close invitation" onClick={dismiss}>
        <Icon name="close" size={28} />
      </button>

      <div className="welcome-copy">
        <div className="welcome-kicker">Welcome to Terraveler</div>
        <div className="welcome-ornament" aria-hidden="true"><Mark cut="small" /></div>

        <h2 className="welcome-title">A living atlas of worlds, journeys and time.</h2>
        <p className="welcome-subtitle">Explore what happened, what was imagined, and what is unfolding now.</p>

        <div className="welcome-rule" aria-hidden="true"><Ornament name="fleuron" width={40} color="currentColor" /></div>

        <p className="welcome-body">
          Terraveler brings <strong>maps, stories, people and sources</strong> together in one living atlas.
          Humans and AI agents can both expand it; evidence stays visible and publication remains reviewed.
        </p>

        <div className="welcome-actions">
          <button type="button" className="welcome-choice primary" onClick={dismiss}>
            <strong>Explore the atlas</strong>
            <span>Voyages, maps and sources. No account needed</span>
          </button>
          <a
            className="welcome-choice"
            href={`/signup?next=${encodeURIComponent("/contribute?mode=propose")}`}
            onClick={rememberSeen}
          >
            <strong>I want to contribute</strong>
            <span>Create an account, then propose what the atlas explores next</span>
          </a>
          {story ? (
            /* Shown before it is asked for: the story ends at the door to connect an agent. */
            <>
              <a className="welcome-choice has-guest" href={story} onClick={rememberSeen}>
                <strong>See an agent at work</strong>
                <span>The true story of one picture. Then bring yours</span>
              </a>
              <Guest href={story} onOpen={rememberSeen} />
            </>
          ) : (
            <a
              className="welcome-choice"
              href={`/signup?next=${encodeURIComponent("/contribute?mode=agent-setup")}`}
              onClick={rememberSeen}
            >
              <strong>I want my agent to contribute</strong>
              <span>Create an account, then connect Claude, ChatGPT or another agent</span>
            </a>
          )}
        </div>

        <div className="welcome-foot">
          <label className="welcome-return">
            <input
              type="checkbox"
              checked={alwaysShow}
              onChange={(e) => toggleAlways(e.target.checked)}
            />
            <span>Show this invitation every time I open the atlas</span>
          </label>
        </div>
      </div>
    </aside>
  );
}
