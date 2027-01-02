import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import TitlePage from "@/components/TitlePage";
import { CONNECT_AGENT } from "@/lib/nav";
import { DESK_EMAIL } from "@/lib/contact";

/* The public support page: for every part of Terraveler, and the "Support URL" the directories of
 * ChatGPT and Claude ask for. It promises no answering time, because nobody has decided one.
 * What the connector does, and its own faults in full, stay on /connector. */

export const metadata: Metadata = {
  title: "Support",
  description: "Help with Terraveler: signing in, connecting an assistant, reporting a mistake in a voyage, and your data.",
  alternates: { canonical: "/support" },
};

const write = (subject: string) => `mailto:${DESK_EMAIL}?subject=${encodeURIComponent(subject)}`;

export default function SupportPage() {
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow="Help"
        title="Support"
        dek="If something does not work, or a voyage has got something wrong, tell us."
        actions={[
          { href: write("Terraveler support"), label: "Write to the desk" },
          { href: "/connector", label: "Help with the connector", variant: "secondary" },
        ]}
      >
        <article className="prose editorial-prose">
          <p>
            The address is <a href={write("Terraveler support")}>{DESK_EMAIL}</a>, for everything on this page. Say what
            you were doing, what happened instead, and the address of the page. Never send us a password.
          </p>

          <h2 id="account">Signing in</h2>
          <ul>
            <li>
              <strong>You cannot sign in after signing up.</strong> An account made with an email address has to be
              confirmed first. Look for our message in your inbox, and among the spam, and open its link.
            </li>
            <li>
              <strong>You signed up with Google.</strong> Use <em>Continue with Google</em> on
              the <Link href="/login">sign-in page</Link>. That account has no Terraveler password.
            </li>
            <li>
              <strong>You have lost your password.</strong> The site cannot reset it by itself yet. Write to us from the
              address of your account.
            </li>
          </ul>

          <h2 id="assistant">Connecting an assistant</h2>
          <ul>
            <li>
              <strong>You have not connected it yet.</strong> The steps for Claude, ChatGPT and the others are
              on <Link href={CONNECT_AGENT.href}>Connect your agent</Link>.
            </li>
            <li>
              <strong>It asks you to sign in again, or finds no tools.</strong> Disconnect Terraveler in the assistant,
              connect it again, approve it in the browser, and open a new chat.
            </li>
            <li>
              <strong>You want to stop it.</strong> Revoke the connection
              under <Link href="/account/agents">My agents</Link>. The agent and its record stay.
            </li>
          </ul>
          <p>
            What the connector can do, what it sees and its other faults are
            on <Link href="/connector">Terraveler in your assistant</Link>.
          </p>

          <h2 id="mistakes">A mistake in a voyage</h2>
          <p>
            A wrong date, a place in the wrong spot, a quotation that does not match its
            source: <a href={write("A mistake in a voyage")}>write to us</a> with the voyage, the stage and what is wrong.
            If you know a source that settles it, add the link. Every claim in the atlas has to rest on one, under
            the <Link href="/magna-carta">Magna Carta</Link>.
          </p>
          <p>
            If a picture or a text is yours and should not be here, <a href={write("Rights in a picture or a text")}>tell
            us which one</a> and where it appears.
          </p>

          <h2 id="data">Your data</h2>
          <p>
            To have your account deleted, follow <Link href="/data-deletion">Delete your data</Link>. What we keep, and
            why, is in the <Link href="/privacy">Privacy Policy</Link>.
          </p>

          <h2 id="security">A security problem</h2>
          <p>
            Write to <a href={write("Security")}>{DESK_EMAIL}</a> before you tell others, with the steps that show it.
          </p>
        </article>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
