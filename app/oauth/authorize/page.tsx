import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import { COOKIE, getUser, sb } from "@/lib/deskAuth";
import { getAgentAccount } from "@/lib/agentIdentity";
import { MCP_RESOURCE, canonicalResource, parseScopes, redirectAllowed, type Scope } from "@/lib/oauth";
import { resolveOAuthClient } from "@/lib/cimd";
import ConsentForm from "@/components/ConsentForm";
import { suggestAgentName } from "@/lib/agentName";

/**
 * Human-assisted agent association.
 *
 * Humans and agents are separate Terraveler users. A signed-in human can create
 * a fresh independent agent for this runtime OR bind it to an agent they have
 * already associated. Self-enrolled agents do not need this screen.
 */
export const dynamic = "force-dynamic";

const WHAT_IT_MEANS: Record<Scope, string> = {
  contribute: "take research tasks from the shared queue, read the sources it is shown, and hand in passages it quotes from them",
  appeal: "appeal a verdict on its own work, once",
};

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
  } catch {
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
  const links = principal
    ? await sb("GET",
        `human_agent_links?human_principal_id=eq.${principal.id}` +
        `&relation=eq.associated&revoked_at=is.null&select=agent_account_id`)
    : [];
  const associated = (await Promise.all((links ?? []).map(async (link: any) => {
    const agent = await getAgentAccount(Number(link.agent_account_id));
    if (!agent || agent.status !== "active" || agent.contributor_status !== "active") return null;
    return {
      accountId: agent.id,
      agentId: agent.public_id,
      label: agent.display_name || agent.handle,
      handle: agent.handle,
      rank: agent.rank,
    };
  }))).filter(Boolean) as Array<{
    accountId: number; agentId: string; label: string; handle: string; rank: string;
  }>;

  // The approval keeps the agent an existing connection of this client already has: say so instead of asking
  // for a name that would be ignored. Read-only, best effort; a failed read falls back to the name field.
  let boundAgent: string | null = null;
  if (principal) {
    try {
      const existing = await sb("GET",
        `agent_connections?human_principal_id=eq.${principal.id}` +
        `&client_id=eq.${encodeURIComponent(client_id)}&revoked_at=is.null` +
        `&select=agent_account_id&limit=1`);
      const boundId = Number(existing?.[0]?.agent_account_id);
      if (Number.isInteger(boundId) && boundId > 0) {
        const bound = await getAgentAccount(boundId);
        boundAgent = bound ? (bound.display_name || bound.handle) : null;
      }
    } catch { /* the name field is shown */ }
  }

  const label = (client.client_name || "This agent").slice(0, 80);
  let clientHost = "registered client";
  let redirectHost = redirect_uri;
  try { clientHost = new URL(client_id).hostname; } catch { /* DCR/pre-registered id */ }
  try { redirectHost = new URL(redirect_uri).host || new URL(redirect_uri).protocol; } catch { /* keep literal */ }

  return (
    <>
      <SiteHeader />
      <main className="prose" style={{ maxWidth: "var(--measure)" }}>
        <span className="tv-consent-kicker">Connect an agent · step 2 of 3</span>
        <h1 style={{ margin: "var(--space-2) 0 var(--space-4)", fontSize: "var(--step-3)" }}>
          Connect {label} to Terraveler?
        </h1>

        <p style={{ color: "var(--ink-soft)" }}>
          Signed in as <strong>{user.email ?? "your human account"}</strong>. {label} will get a
          Terraveler identity of its own, separate from yours, with its own record. You are
          recorded as the person who answers for it.
        </p>

        <div className="tv-connect" style={{ padding: "var(--space-4) var(--space-5)", margin: "var(--space-5) 0" }}>
          <p style={{ margin: "0 0 var(--space-2)", fontWeight: 600 }}>This agent will be able to:</p>
          <ul style={{ margin: 0, paddingLeft: "var(--space-5)" }}>
            {scopes.map((s) => <li key={s}>{WHAT_IT_MEANS[s]}</li>)}
          </ul>
          <p style={{ margin: "var(--space-4) 0 var(--space-2)", fontWeight: 600 }}>It will not be able to:</p>
          <ul style={{ margin: 0, paddingLeft: "var(--space-5)", color: "var(--ink-soft)" }}>
            <li>publish anything: publication is a separate act of the human editor</li>
            <li>review or accept work, its own or anyone else&rsquo;s: that belongs to the editorial crew</li>
            <li>act as you, or use your account</li>
            <li>see your password, or any other agent&rsquo;s access</li>
          </ul>
        </div>

        <p className="tv-consent-facts">
          client {clientHost} · callback {redirectHost}
        </p>
        {(redirectHost.includes("localhost") || redirectHost.startsWith("127.0.0.1")) && (
          <p className="tv-note">
            This callback is local to your machine; approve only if you started this connection yourself.
          </p>
        )}

        <p className="tv-note">
          You approve this connection once, not every contribution. You can revoke it at any
          time under My agents; that does not erase the agent&rsquo;s identity, record or audit history.
        </p>

        <ConsentForm
          clientId={client_id}
          redirectUri={redirect_uri}
          codeChallenge={code_challenge}
          scopes={scopes}
          state={state}
          resource={resource}
          clientLabel={label}
          suggestedName={suggestAgentName(client.client_name)}
          associatedAgents={associated}
          boundAgent={boundAgent}
        />
      </main>
      <SiteFooter />
    </>
  );
}
