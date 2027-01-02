/* OpenAI's proof that this domain is ours: the plugin portal gives a token and reads it back here as
 * plain text, nothing around it. The token is public once served, but it belongs to one submission,
 * so it is set as OPENAI_APPS_CHALLENGE where the site is deployed and not written in the code.
 * Without it there is nothing to prove, and the address does not exist. */

export const dynamic = "force-dynamic";

export function GET() {
  const token = process.env.OPENAI_APPS_CHALLENGE?.trim();
  if (!token) return new Response("Not found", { status: 404 });
  return new Response(token, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
