"use client";

import { useEffect } from "react";

/* The home page shows a voyage; the address bar should name it.
 *
 * Without this the bar said "/" whatever was on the map, so the one thing a
 * reader copies to share what they are looking at pointed somewhere else.
 * replaceState rather than a redirect: the page is already here, nothing
 * reloads, and Back still leaves the site instead of bouncing to "/". */
export default function VoyageAddress({ path }: { path: string }) {
  useEffect(() => {
    if (window.location.pathname !== "/") return;
    const { search, hash } = window.location;
    window.history.replaceState(window.history.state, "", `${path}${search}${hash}`);
  }, [path]);
  return null;
}
