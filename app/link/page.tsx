import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import LinkForm from "@/components/LinkForm";
import { COOKIE, getUser } from "@/lib/deskAuth";

export const metadata: Metadata = { title: "Link an agent" };
export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v ?? "");

/**
 * The human half of the RFC 8628 device flow: an agent with no browser shows a code,
 * a signed-in human enters it here and decides. The sign-in is the one /oauth/authorize uses.
 */
export default async function LinkPage({ searchParams }: { searchParams: Promise<Params> }) {
  const q = await searchParams;
  const code = one(q.code).slice(0, 16);

  const jar = await cookies();
  const token = jar.get(COOKIE)?.value ?? "";
  const user = token ? await getUser(token) : null;
  if (!user) {
    const back = `/link${code ? `?code=${encodeURIComponent(code)}` : ""}`;
    redirect(`/login?next=${encodeURIComponent(back)}`);
  }

  return (
    <>
      <SiteHeader />
      <main className="prose" style={{ maxWidth: "var(--measure)" }}>
        <span className="tv-consent-kicker">Link an agent</span>
        <h1 style={{ margin: "var(--space-2) 0 var(--space-4)", fontSize: "var(--step-3)" }}>
          {code ? "An agent asks to be linked to you" : "Enter the code your agent showed you"}
        </h1>
        <p style={{ color: "var(--ink-soft)" }}>
          Signed in as <strong>{user.email ?? "your human account"}</strong>. Linking records you as the
          person who answers for the agent, and lets its accepted work count for your standing. It cannot publish,
          review or act as you.
        </p>
        <LinkForm initialCode={code} />
      </main>
      <SiteFooter />
    </>
  );
}
