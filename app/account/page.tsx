import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import SiteHeader from "@/components/SiteHeader";
import SiteFooter from "@/components/SiteFooter";
import TitlePage from "@/components/TitlePage";
import AccountWorkspace, { accountSentence } from "@/components/AccountWorkspace";
import { accountOf } from "@/lib/accountFeed";
import type { CreditKind } from "@/lib/credits";
import { COOKIE, dataApi, getUser } from "@/lib/deskAuth";
import { ensureHumanContributor } from "@/lib/humanContributor";

export const metadata: Metadata = {
  title: "Your account",
  description: "What is waiting for you, what you sent, your agents and how you sign.",
};

export const dynamic = "force-dynamic";

async function safeData(path: string): Promise<any[]> {
  try { return await dataApi("GET", path); } catch { return []; }
}

export default async function AccountPage() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value ?? "";
  const user = token ? await getUser(token) : null;
  if (!user) redirect(`/login?next=${encodeURIComponent("/account")}`);

  const contributor = await ensureHumanContributor(user);
  const now = Date.now();
  const fields = "id,title,description,kind,priority,status,claimed_by,claimed_at,context_voyage,context_waypoint_seq,context_place";
  const offerFields = "id,title,context_voyage,context_waypoint_seq,context_place,requested_agent_id,requested_agent_name,requested_agent_handle";

  const [account, mine, follows, offers, kind] = await Promise.all([
    // Null is said on the page: an empty account would tell somebody with work in hand that they have none.
    accountOf((_, path) => dataApi("GET", path), contributor, now).catch((error) => { console.error("account: not read", error); return null; }),
    safeData(
      `editorial_gaps?claimed_by=eq.${encodeURIComponent(contributor.handle)}` +
        `&status=eq.claimed&order=claimed_at.desc&select=${fields}`,
    ),
    safeData(
      `chartroom_follows?contributor_id=eq.${contributor.id}` +
        `&order=created_at.desc&select=editorial_gap_id`,
    ),
    safeData(
      `chartroom_waypoints?requested_agent_offered_by_contributor_id=eq.${contributor.id}` +
        `&status=eq.open&order=requested_agent_offered_at.desc&select=${offerFields}`,
    ),
    dataApi("GET", `contributor_credits?human_principal_id=eq.${contributor.humanPrincipalId}&select=kind`)
      .then((rows): CreditKind | null => rows?.[0]?.kind ?? "none").catch(() => null),
  ]);

  const followedIds = follows.map((row) => Number(row.editorial_gap_id)).filter(Number.isInteger);
  const followed = followedIds.length
    ? await safeData(`editorial_gaps?id=in.(${followedIds.join(",")})&select=${fields}`)
    : [];

  return (
    <>
      <SiteHeader />
      <TitlePage
        title="Your account"
        dek={account ? accountSentence(account, { mine: mine.length, others: offers.length + followed.length }, kind) : "Your account cannot be read just now. Nothing is lost: open this page again in a while."}
      >
        {account && <AccountWorkspace account={account} mine={mine} offers={offers} followed={followed} now={now} />}
      </TitlePage>
      <SiteFooter />
    </>
  );
}
