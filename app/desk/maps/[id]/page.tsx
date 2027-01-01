import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import DeskRail from "@/components/desk/DeskRail";
import MapJudge from "@/components/desk/MapJudge";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import { COOKIE, dataApi, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { deskWaiting } from "@/lib/deskWaiting";
import { caseOf, letterOf, missingStops, previousDelivery, readMapDelivery, stopViews } from "@/lib/mapDeliveries";
import { questionsFor } from "@/lib/mapQuestions";
import "../../editorial.css";

/* A map somebody drew, and the questions the editor answers about it. The
   address exists only with MAP_DRAWING_ENABLED. The session is checked here,
   before anything is read. */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Improve a map · Desk · Terraveler", robots: { index: false, follow: false } };

export default async function DeskMapPage({ params }: { params: Promise<{ id: string }> }) {
  if (!mapDrawingEnabled()) notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const { id } = await params;
  const [read, home] = await Promise.all([
    readMapDelivery(Number(id), dataApi).then(async (map) => ({ map, before: map && await previousDelivery(map, dataApi) }), () => null),
    readDeskHome().catch(() => null),
  ]);
  if (read && !read.map) notFound();
  const map = read?.map, before = read?.before ?? null;
  return <div className="desk-night desk-room">
    <DeskRail active="today" waiting={deskWaiting(home)}>
      {map ? <MapJudge key={map.status} id={map.id} status={map.status} kind={map.kind} sheet={map.manifest.layout === "sheet"} title={map.title}
          questions={questionsFor(caseOf(map))} stops={stopViews(map, before)} missing={missingStops(map, before)} again={!!before} letter={letterOf(map)}
          facts={{ author: map.manifest.author.name, authorUrl: map.manifest.author.url, work: `${map.manifest.work.title}, ${map.manifest.work.author}`, license: map.manifest.license,
            madeWith: map.manifest.made_with, repo: map.repo, commit: map.commit_sha, megabytes: map.files.reduce((n, f) => n + f.bytes, 0) / 1e6,
            texts: map.manifest.texts.map((t) => ({ label: `${t.title} (${t.license})`, url: t.source_url })),
            borrowed: (map.manifest.borrowed ?? []).map((b) => ({ label: `${b.title}, ${b.creator}, ${b.date} (${b.license})`, url: b.source_url })) }} />
        : <main className="mj"><h1 className="mj-title">This map could not be read</h1><p className="mj-lede">The Desk could not reach its records, so nothing is shown and nothing was changed. Load the page again in a moment.</p></main>}
    </DeskRail>
  </div>;
}
