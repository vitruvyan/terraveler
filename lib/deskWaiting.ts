import type { DeskWaiting } from "./deskPlaces";

/* The one figure on the rail: what waits for the editor, said beside Today.
   It was printed on the home page only, so the rail changed as you moved; every
   Desk page reads it now, from the same record the Today page is drawn from.
   An unread queue prints nothing rather than a zero it cannot vouch for. */
export function deskWaiting(data: { decisions?: unknown[] | null } | null | undefined): DeskWaiting {
  const n = data?.decisions?.length ?? 0;
  return n > 0 ? { today: n } : {};
}
