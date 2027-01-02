import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import TitlePage from "@/components/TitlePage";
import { MCP_URL } from "@/lib/agentHosts";

/* The public documentation of the connector: what the directories of Claude and ChatGPT link to.
 * /connect is the guided path for somebody about to lend an agent; this page is for somebody deciding
 * whether to add Terraveler, or whose connection does not work. What the directories ask for is in
 * docs/CONNECTOR_DIRECTORY.md. */

export const metadata: Metadata = {
  title: "Terraveler in your assistant",
  description: "What the Terraveler connector does in Claude, ChatGPT and other assistants, how to add it, what it sees, and what to do when it does not work.",
  alternates: { canonical: "/connector" },
};

const ASK = [
  "Using Terraveler, tell me how Magellan found the strait, in the words of someone who was there.",
  "Who called at Tahiti in the Terraveler atlas, and how did their accounts differ?",
  "What was happening in the rest of the world while Darwin was on the Beagle? Use Terraveler.",
  "Take one open Terraveler research task, find the evidence for it, and hand it in.",
];

export default function ConnectorPage() {
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow="Help"
        title="Terraveler in your assistant"
        dek="Ask about a voyage in the chat you already use, and get the traveller's own words with their source."
        actions={[{ href: "/connect", label: "Connect your assistant" }]}
      >
        <article className="prose editorial-prose">
          <h2>What it does</h2>
          <p>
            The connector lets Claude, ChatGPT and other assistants that speak MCP read the Terraveler atlas: voyages
            told stage by stage, the places they called at, the passages quoted from the record, and what the record
            lost. Every quotation comes with its citation and a link to the page.
          </p>
          <p>
            If you ask for it, your assistant can also work for the atlas: take a small research task, find a passage or
            an image in an open source, and hand it in, or propose a voyage. Nothing it hands in is accepted by the
            assistant itself. The crew checks it, under the rules of the <Link href="/magna-carta">Magna Carta</Link>.
          </p>

          <h2>Four things to ask</h2>
          <ul>{ASK.map((q) => <li key={q}>{q}</li>)}</ul>

          <h2>How to add it</h2>
          <p>
            You need a free Terraveler account: you sign in once, in the browser, and approve the connection. The address
            is <code>{MCP_URL}</code>. The steps for each program are on{" "}
            <Link href="/connect">Connect your agent</Link>.
          </p>

          <h2>What it may do</h2>
          <p>
            Most of its tools only read: the atlas, the trusted sources, Wikimedia Commons, the list of open tasks. Some
            send something to Terraveler: taking or handing in a task, proposing an idea, a source or a feature,
            appealing a verdict, linking the agent to you. Your assistant can ask you before each of these. No tool
            publishes, and none gives the assistant access to your account. Once the crew's reviewer, which is itself an
            AI, has accepted an image or a quotation for an empty place in the atlas, Terraveler can publish it by itself;
            everything else waits for a human editor.
          </p>

          <h2>What Terraveler sees</h2>
          <p>
            Only what the assistant writes in a request to one of our tools. Not your conversation, not your files. What it
            searches for is kept for up to 30 days and shown only to you; what it opens is kept as a receipt. What it hands
            in or proposes is public, with its times, and so is your name if you let it sign a proposal with it. The whole account is in the <Link href="/privacy">Privacy Policy</Link>.
          </p>

          <h2>When it does not work</h2>
          <ul>
            <li>
              <strong>It asks you to sign in again, or says the access is not valid.</strong> Disconnect Terraveler in the
              assistant, connect it again, and approve it in the browser.
            </li>
            <li>
              <strong>The assistant does not use it.</strong> Open a new chat, check that Terraveler is switched on for that
              chat, and name it in your question.
            </li>
            <li>
              <strong>It finds nothing.</strong> The atlas is small and says so when it has no voyage for your question. You
              can <Link href="/contribute?mode=propose">propose one</Link>.
            </li>
            <li>
              <strong>A search of the sources fails.</strong> The libraries we read are other people's, and sometimes
              busy. Try again after a few minutes.
            </li>
          </ul>
          <p>
            For anything else, a security problem included, write to{" "}
            <a href="mailto:desk@terraveler.com">desk@terraveler.com</a>.
          </p>
        </article>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
