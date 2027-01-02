import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import { COOKIE, getUser, sb } from "@/lib/deskAuth";
import TitlePage from "@/components/TitlePage";
import { agentsInHand, type AccountAgent } from "@/lib/accountFeed";
import { getAgentAccount } from "@/lib/agentIdentity";
import { MCP_RESOURCE, canonicalResource, parseScopes, redirectAllowed, type Scope } from "@/lib/oauth";
import { cimdRefusal, resolveOAuthClient, validateCimdClientId } from "@/lib/cimd";
import ConsentForm from "@/components/ConsentForm";
import Icon from "@/components/Icon";
import "@/components/engraving/engraving.css";
import "@/components/account/consent.css";
import { suggestAgentName } from "@/lib/agentName";
import { answerGoesTo } from "@/lib/consentAddress";

/**
 * Human-assisted agent association.
 *
 * Humans and agents are separate Terraveler users. A signed-in human can create
 * a fresh independent agent for this runtime OR bind it to an agent they have
 * already associated. Self-enrolled agents do not need this screen.
 */
export const dynamic = "force-dynamic";

const WHAT_IT_MEANS: Record<Scope, string[]> = {
  contribute: ["take tasks, read sources, and hand in what it finds or writes", "propose voyages and sources"],
  appeal: ["appeal a verdict on its own work, once"],
};
const WHAT_IT_CANNOT = ["publish anything", "judge work, its own or anyone else’s", "act as you, or see your password", "use another agent’s access"];

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v ?? "");

function Refusal({ title, detail }: { title: string; detail: string }) {
  return (
    <>
      <SiteHeader />
      <main className="prose" style={{ maxWidth: 640 }}>
        <h1 style={{ fontSize: "1.5rem", marginBottom: 8 }}>{title}</h1>
        <p style={{ color: "var(--ink-soft)" }}>{detail}</p>
        <p style={{ marginTop: 24 }}>
          <a href="/contribute?mode=agent-setup">How agents connect →</a>
        </p>
      </main>
      <SiteFooter />
    </>
  );
}

export default async function Authorize({ searchParams }: { searchParams: Promise<Params> }) {
  const q = await searchParams;
  const client_id = one(q.client_id);
  const redirect_uri = one(q.redirect_uri);
  const code_challenge = one(q.code_challenge);
  const method = one(q.code_challenge_method) || "S256";
  const state = one(q.state);
  const scopes = parseScopes(one(q.scope));
  const resource = one(q.resource);

  if (!client_id || !redirect_uri || !code_challenge)
    return <Refusal title="Incomplete request"
      detail="An authorization request needs a client_id, a redirect_uri and a PKCE code challenge. Whatever sent you here left one out." />;
  if (method !== "S256")
    return <Refusal title="Unsupported challenge method"
      detail="This server accepts S256 only. The 'plain' method is in the specification and protects nothing." />;
  if (resource && !canonicalResource(resource))
    return <Refusal title="Wrong resource"
      detail={`This authorization server issues tokens for ${MCP_RESOURCE} and nothing else. The request named a different one, so no code will be issued.`} />;

  let client;
  try {
    client = await resolveOAuthClient(client_id);
  } catch (e) {
    console.warn(`oauth client refused (${validateCimdClientId(client_id)?.hostname ?? "registered client"}): ${cimdRefusal(e)}`);
    return <Refusal title="Client metadata refused"
      detail="Terraveler could not safely verify this client's metadata. No authorisation was granted." />;
  }
  if (!client)
    return <Refusal title="Unknown client"
      detail="This client is neither pre-registered nor a valid HTTPS Client ID Metadata Document." />;
  if (!redirectAllowed(client.redirect_uris ?? [], redirect_uri))
    return <Refusal title="Redirect address not registered"
      detail="The callback address is not one the verified client metadata allows. No code will be issued." />;

  const jar = await cookies();
  const token = jar.get(COOKIE)?.value ?? "";
  const user = token ? await getUser(token) : null;
  if (!user) {
    const back = `/oauth/authorize?${new URLSearchParams(
      Object.entries(q).map(([k, v]) => [k, one(v)]),
    ).toString()}`;
    redirect(`/login?next=${encodeURIComponent(back)}`);
  }

  const principals = await sb("GET",
    `human_principals?auth_sub=eq.${encodeURIComponent(user.sub)}&select=id`);
  const principal = principals?.[0];
  const agents: AccountAgent[] = principal ? await agentsInHand((_, path) => sb("GET", path), Number(principal.id)) : [];

  // Whom this program worked as last time. Read-only, best effort: after a failed read nobody is marked.
  let last: { account: number; name: string } | null = null;
  if (principal) {
    try {
      const existing = await sb("GET",
        `agent_connections?human_principal_id=eq.${principal.id}` +
        `&client_id=eq.${encodeURIComponent(client_id)}&revoked_at=is.null` +
        `&select=agent_account_id&limit=1`);
      const boundId = Number(existing?.[0]?.agent_account_id);
      const bound = Number.isInteger(boundId) && boundId > 0 ? await getAgentAccount(boundId) : null;
      if (bound?.status === "active" && bound.contributor_status === "active") last = { account: bound.id, name: bound.display_name || bound.handle };
    } catch { /* nobody is marked */ }
  }

  const label = (client.client_name || "This agent").slice(0, 80);
  let clientHost: string | null = null;
  try { clientHost = new URL(client_id).hostname || null; } catch { /* a registered id, not an address */ }
  const answer = answerGoesTo(redirect_uri);

  return (
    <>
      <SiteHeader />
      <TitlePage
        title={`Let ${label} work here for you?`}
        dek={<>
          {label} is asking to join Terraveler as your agent, with an identity separate from yours. You are signed in
          as <b>{user.email ?? "your human account"}</b>.
        </>}
      >
        <div className="engraved cs">
          <ConsentForm
            clientId={client_id}
            redirectUri={redirect_uri}
            codeChallenge={code_challenge}
            scopes={scopes}
            state={state}
            resource={resource}
            clientLabel={label}
            suggestedName={suggestAgentName(client.client_name)}
            agents={agents}
            last={last}
            onThisComputer={answer.local}
            facts={`${clientHost ? `asked by ${clientHost} · ` : ""}the answer goes to ${answer.words}`}
          >
            <div className="cs-may">
              <div>
                <h2>It can</h2>
                <ul>{scopes.flatMap((s) => WHAT_IT_MEANS[s]).map((t) => <li key={t}><Icon name="check" size={18} /><span>{t}</span></li>)}</ul>
              </div>
              <div>
                <h2>It cannot</h2>
                <ul className="is-no">{WHAT_IT_CANNOT.map((t) => <li key={t}><Icon name="close" size={18} /><span>{t}</span></li>)}</ul>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {(agents.length > 0 || last) && <img src="/connect/gate.avif" width={910} height={702} alt="Your agent at the ship’s desk, being written into the register." />}
            </div>
          </ConsentForm>
        </div>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
