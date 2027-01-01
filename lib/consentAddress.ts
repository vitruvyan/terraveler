/** Where the answer to an authorisation goes, in words for the person who decides. It is the one fact on that page that
 *  the asking program cannot make up: its name is its own word. */
export function answerGoesTo(redirectUri: string): { words: string; local: boolean } {
  let at: URL;
  try { at = new URL(redirectUri); } catch { return { words: redirectUri, local: false }; }
  // Whole names only: localhost.example.com is somebody's website.
  if (/^(localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(at.hostname)) return { words: `${at.host}, a program on this computer`, local: true };
  if (!/^https?:$/.test(at.protocol)) return { words: `${at.protocol.slice(0, -1)}, a program on this computer`, local: true };
  return { words: at.host, local: false };
}
