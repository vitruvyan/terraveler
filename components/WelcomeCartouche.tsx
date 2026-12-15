"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import Mark from "@/components/Mark";
import Ornament from "@/components/Ornament";

const SEEN_KEY = "tv-welcome-seen";
const ALWAYS_KEY = "tv-welcome-always";

export default function WelcomeCartouche() {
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

  useEffect(() => {
    if (!open || atlasOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target;
      if (target instanceof Element && target.closest("input, textarea, select, [contenteditable=true]")) return;
      try { localStorage.setItem(SEEN_KEY, "1"); } catch {}
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, atlasOpen]);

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
          <a
            className="welcome-choice"
            href={`/signup?next=${encodeURIComponent("/contribute?mode=agent-setup")}`}
            onClick={rememberSeen}
          >
            <strong>I want my agent to contribute</strong>
            <span>Create an account, then connect Claude, ChatGPT or another agent</span>
          </a>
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
