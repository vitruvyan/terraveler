/**
 * Where a person may be sent after signing in.
 *
 * `next=` is written by whoever made the link, and /login is reachable without
 * an account, so it must never lead off the site. Looking at the first
 * characters is not enough: browsers read a backslash as a slash and drop tabs
 * and newlines, so `/\host` and `/<tab>/host` both mean `//host`, another site.
 * The value is therefore resolved with the parser a browser uses, and only what
 * that parser placed on our own origin is returned.
 *
 * Every page and component that takes a return path uses this one function.
 * Returns "" when the value is not a path on this site.
 */
const BASE = "https://terraveler.invalid";

export function safeReturnPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/")) return "";
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return "";
  }
  if (url.origin !== BASE) return "";
  // `/.//host` resolves on our origin to the path `//host`, which would leave
  // the site when the browser resolves it a second time.
  if (url.pathname.startsWith("//")) return "";
  return url.pathname + url.search + url.hash;
}
