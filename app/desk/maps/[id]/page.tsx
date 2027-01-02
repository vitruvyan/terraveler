import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import DeskRail from "@/components/desk/DeskRail";
import MapJudge from "@/components/desk/MapJudge";
import { deskMapsOn } from "@/lib/agentCapabilities";
import { COOKIE, dataApi, dataRpc, verifyToken } from "@/lib/deskAuth";
import { readDeskHome } from "@/lib/deskHomeRead";
import { deskWaiting } from "@/lib/deskWaiting";
import { caseOf, isWithdrawn, letterOf, missingStops, previousDelivery, readMapDelivery, stopViews, wordChanges, type MapDelivery } from "@/lib/mapDeliveries";
import { heldNames, worldFaults } from "@/lib/worldPage";
import { questionsFor } from "@/lib/mapQuestions";
import "../../editorial.css";

/* A map somebody drew, and the questions the editor answers about it. The
   address exists only with MAP_DRAWING_ENABLED, or a linked worlds repository. The session is checked here,
   before anything is read. */

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Improve a map · Desk · Terraveler", robots: { index: false, follow: false } };

/** A stop that is new is read whole under its own question; here only what changed in what was there before. */
const textsToRead = (map: MapDelivery, before: Awaited<ReturnType<typeof previousDelivery>>) => {
  const fresh = map.tree_sha ? [] : stopViews(map, before).filter((s) => s.change === "new").map((s) => `${s.name}, `);
  return wordChanges(map, before).filter((w) => !fresh.some((n) => w.where.startsWith(n)));
};

export default async function DeskMapPage({ params }: { params: Promise<{ id: string }> }) {
  if (!deskMapsOn()) notFound();
  const token = (await cookies()).get(COOKIE)?.value;
  const auth = token ? await verifyToken(token).catch(() => ({ ok: false })) : { ok: false };
  if (!auth.ok) redirect("/desk");

  const { id } = await params;
  const [read, home] = await Promise.all([
    readMapDelivery(Number(id), dataApi).then(async (map) => {
      const [before, looked] = map ? await Promise.all([previousDelivery(map, dataApi), map.looked_id ? readMapDelivery(map.looked_id, dataApi) : null]) : [null, null];
      // Opening it is what "since you last looked" counts from.
      if (map?.status === "waiting" && map.tree_sha) await dataRpc("see_map_delivery", { p_id: map.id }).catch(() => {});
      const own = !!map && !map.tree_sha && map.kind === "whole" && map.status === "accepted";
      return { map, before, looked, page: own ? { href: `/world/${map.world}`, off: await isWithdrawn(map.id, dataApi) } : null };
    }).catch(() => null),
    readDeskHome().catch(() => null),
  ]);
  if (read && !read.map) notFound();
  const map = read?.map, before = read?.before ?? null, looked = read?.looked ?? null;
  return <div className="desk-night desk-room">
    <DeskRail active="today" waiting={deskWaiting(home)}>
      {map ? <MapJudge key={map.id} id={map.id} status={map.status} kind={map.kind} sheet={map.manifest.layout === "sheet"} title={map.title}
          questions={questionsFor(caseOf(map))} stops={stopViews(map, before)} missing={missingStops(map, before)} again={!!before} world={map.tree_sha ? map.world : null} pull={map.pull} problems={map.tree_sha && map.status === "waiting" ? worldFaults(map) : []} ours={map.tree_sha ? heldNames(map, before) : []}
          words={textsToRead(map, before)} page={read!.page} since={looked && { changed: stopViews(map, looked).filter((s) => s.change).map((s) => s.name), missing: missingStops(map, looked), words: wordChanges(map, looked).length }} letter={letterOf(map)}
          facts={{ author: map.manifest.author.name, authorUrl: map.manifest.author.url, work: [map.manifest.work.title, map.manifest.work.author, map.manifest.work.year].filter(Boolean).join(", "), invented: map.manifest.invented, license: map.manifest.license,
            madeWith: map.manifest.made_with, repo: map.repo, commit: map.commit_sha, megabytes: map.files.reduce((n, f) => n + f.bytes, 0) / 1e6,
            texts: map.manifest.texts.map((t) => ({ label: `${t.title} (${t.license})`, url: t.source_url })),
            borrowed: (map.manifest.borrowed ?? []).map((b) => ({ label: `${b.title}, ${b.creator}, ${b.date} (${b.license})`, url: b.source_url })) }} />
        : <main className="mj"><h1 className="mj-title">This map could not be read</h1><p className="mj-lede">The Desk could not reach its records, so nothing is shown and nothing was changed. Load the page again in a moment.</p></main>}
    </DeskRail>
  </div>;
}
