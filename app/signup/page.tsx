import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import AccountAuth from "@/components/AccountAuth";
import { COOKIE, getUser } from "@/lib/deskAuth";
import { safeReturnPath } from "@/lib/returnPath";

export const metadata: Metadata = { title: "Create your account" };
export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

export default async function SignupPage({ searchParams }: { searchParams: Promise<Params> }) {
  const q = await searchParams;
  const nextRaw = Array.isArray(q.next) ? q.next[0] : q.next;
  const next = safeReturnPath(nextRaw ?? "");

  const jar = await cookies();
  const token = jar.get(COOKIE)?.value ?? "";
  const user = token ? await getUser(token) : null;
  if (user) redirect(next || "/account");

  return <AccountAuth mode="signup" />;
}
