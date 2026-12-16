"use client";

import { useEffect } from "react";
import Icon from "@/components/Icon";
import Mark from "@/components/Mark";

/* THE IMPRINT — whose chart this is, which voyage, and that there are others.
 *
 * The first of the three classes of map chrome. It is not a control, so it has
 * no container: ink straight onto the map. The one control inside it is the
 * atlas door, and a door is one dark material all the way through — it was a
 * dark emblem with bare text beside it once, and that half read as a caption
 * under the wordmark wherever the door was put.
 *
 * Shared because it was identical in both experiences down to the JSX, and
 * identical is how it stayed only by luck: the Space copy had already lost the
 * comments that explain why each piece is shaped the way it is, which is the
 * first move of every divergence this repo has paid for.
 */
export default function MapImprint({
  title,
  realm,
  pickerOpen,
  onTogglePicker,
  researchLink,
}: {
  title: string;
  /** The realm's one-word label, from lib/realms.ts: "Earth". */
  realm: string;
  pickerOpen: boolean;
  onTogglePicker: () => void;
  researchLink?: { href: string; label: string };
}) {
  /* Opening the atlas hides the welcome cartouche, and closing it brings the
     cartouche back — it is not dismissed, because opening a panel is not the
     same as having read the welcome. An event is less coupling than lifting
     state through the page for one boolean.

     This lives with the door rather than in each experience because only the
     Earth map ever dispatched it: on a Voyager or a Moon voyage the welcome
     sat there underneath an open Atlas panel. The contract belongs to the
     control that changes the state, so that it cannot be forgotten again. */
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("tv:atlas", { detail: pickerOpen }));
  }, [pickerOpen]);

  return (
    <div className="map-imprint">
      <a className="wordmark map-wordmark brand-lockup" href="/" aria-label="Terraveler home">
        <Mark />Terraveler
      </a>
      {/* A research edition is a different page about the same voyage, so it
          stays a caption-link under the mark. The voyage's own title moved
          into the door below: it was said here AND in the door's aria-label
          AND in the bar, and the door said only "Explore the Atlas", which is
          what the menu's Atlas also said and was a different place. */}
      {researchLink && (
        <a className="map-here" href={researchLink.href}>{researchLink.label}</a>
      )}

      {/* THE SWITCHER. It says where you are — which realm, which voyage — and
          that it opens: "Earth · The Voyage of La Pérouse ⌄". One material
          all the way through, for the reason the door always had. Keep a real
          touch target: on a phone it sits directly over the interactive map,
          so a visually compact pill must still own the site's 44px floor or
          near-edge taps fall through to MapLibre. */}
      <button
        className="map-atlas-door"
        onClick={onTogglePicker}
        aria-expanded={pickerOpen}
        aria-haspopup="dialog"
        aria-label={`Change voyage. Now showing: ${realm}, ${title}`}
        style={{
          minHeight: "var(--tap-min)",
          pointerEvents: "auto",
          touchAction: "manipulation",
        }}
      >
        <span className="door-realm">{realm}</span>
        {/* On a phone the title goes: the bar and the log already carry it,
            and the row has 100px for this control. The realm and the chevron
            still say what it is. */}
        <span className="door-title">{title}</span>
        <Icon name="chevron-down" size={15} />
      </button>
    </div>
  );
}
