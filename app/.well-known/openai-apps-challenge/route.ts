/* OpenAI's proof that this domain is ours: the plugin portal gives a token and reads it back here as
 * plain text, nothing around it. The token is public by design, so it stands here. A new submission
 * brings a new one: replace it. */

const TOKEN = "Tv9yQGLKv7PMhepdmOKTkRdUdPH0f7JAF_JAJSfpGU8";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(TOKEN, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
