"use client";

import { useEffect } from "react";
import { safeReturnPath } from "@/lib/returnPath";

/* What somebody wrote, kept while they sign in.
 *
 * It is written only when the site sends them away to sign in, and taken out of
 * the browser the moment they are back. Local rather than session storage: an
 * account made by email is confirmed from an inbox, which opens another tab. */

const key = (form: string) => `tv:kept:${form}`;

export function useKept<T extends object>(form: string, restore: (kept: T) => void) {
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key(form));
      if (!raw) return;
      localStorage.removeItem(key(form));
      const { at, draft } = JSON.parse(raw);
      // On a shared computer, yesterday's words are somebody else's.
      if (draft && typeof draft === "object" && Date.now() - at < 86_400_000) restore(draft);
    } catch { /* private mode, or not ours */ }
    // Once, when the form opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  // Back from the sign-in page, a browser may show this one as it was left: still sending.
  useEffect(() => {
    const again = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("pageshow", again);
    return () => window.removeEventListener("pageshow", again);
  }, []);

  return (draft: T) => {
    try { localStorage.setItem(key(form), JSON.stringify({ at: Date.now(), draft })); } catch { /* private mode: they will have to write it again */ }
    window.location.href = `/login?next=${encodeURIComponent(safeReturnPath(window.location.pathname + window.location.search))}`;
  };
}

/** Sends a form; "signin" when nobody is signed in. */
export async function post(url: string, body: object): Promise<"sent" | "signin" | { error: string }> {
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) return "sent";
    if (response.status === 401) return "signin";
    if (response.status === 409) return { error: "You have already sent us this one." };
    const { error } = await response.json().catch(() => ({ error: null }));
    return { error: response.status < 500 && error ? error : "We could not record it just now. Try again in a moment." };
  } catch {
    return { error: "We could not reach the atlas. Check your connection and try again." };
  }
}
