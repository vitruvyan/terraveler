import { deskHref } from "@/lib/deskPlaces";
import TitlePage from "@/components/TitlePage";
import EditorialWaypointMap from "@/components/desk/EditorialWaypointMap";
import type { EditorialPreview as Preview } from "@/lib/editorialPreview";
import { checkPreview, flagged, mark, type Finding } from "@/lib/previewChecks";
import "./EditorialPreview.css";

const depictions: Record<string, string> = {
  "period-artwork": "period artwork", "period-map": "period map", "period-document": "period document",
  "later-artwork": "later artwork", "later-map": "later map", "modern-photograph": "modern photograph",
  "modern-reproduction": "modern reproduction", unknown: "undetermined",
};
const verdicts: Record<string, string> = { "ready-for-editor": "Agent review completed", "changes-requested": "The reviewer requested changes", blocked: "The reviewer reported a blocker" };
const MARK: Record<string, string> = { out: "left out", look: "to read", clear: "no finding" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function Findings({ list }: { list: Finding[] }) {
  if (!list.length) return null;
  return <ul className="preview-findings">{list.map((f, i) => <li key={i} data-level={f.level}><span className="preview-finding-level">{MARK[f.level]}</span> {f.text}</li>)}</ul>;
}

export default function EditorialPreview({ preview }: { preview: Preview }) {
  const sourceIndex = new Map(preview.sources.map((s, i) => [s.id, i + 1]));
  const checks = checkPreview(preview);
  const issues = preview.review?.issues.length ?? 0;
  const stopsFlagged = flagged(checks.stops), paragraphsFlagged = flagged(checks.paragraphs), platesFlagged = flagged(checks.plates);
  const nothing = stopsFlagged + paragraphsFlagged + platesFlagged === 0;
  return <TitlePage wide eyebrow="Private editorial preview · not published" title={preview.title}
    meta={[`Saved version #${preview.result_id}`, `Writer task #${preview.task_id}`, ...(preview.created_at ? [preview.created_at] : [])]}
    actions={[{ href: deskHref("voyages", "under-way", { topic_id: String(preview.topic.id) }), label: "Return to project" }, { href: "#revision-request", label: "Request changes", variant: "secondary" }]}>
    <div className="preview-layout">
    <nav className="preview-index" aria-label="Sections of this draft">
      <p className="preview-index-verdict" data-verdict={preview.review?.verdict ?? "none"}>{preview.review ? verdicts[preview.review.verdict] : "No agent review recorded"}{issues > 0 && ` · ${plural(issues, "issue")}`}</p>
      <ol className="preview-index-list">
        <li><a href="#preview-checks">Checks</a><span data-asks={!nothing}>{nothing ? "no finding" : `${stopsFlagged + paragraphsFlagged + platesFlagged} flagged`}</span></li>
        <li><a href="#preview-text">Text</a><span data-asks={paragraphsFlagged > 0}>{paragraphsFlagged > 0 ? `${paragraphsFlagged} of ${preview.paragraphs.length} flagged` : `${preview.paragraphs.length} ¶`}</span></li>
        <li><a href="#preview-waypoints">Route</a><span data-asks={stopsFlagged > 0}>{stopsFlagged > 0 ? `${stopsFlagged} of ${preview.waypoints.length} flagged` : plural(preview.waypoints.length, "stop")}</span>
          {checks.stops.length > 0 && <ol className="preview-index-stops">{checks.stops.map(({ item, findings }) => <li key={item.id}><a href={`#preview-waypoint-${item.id}`}>{item.sequence}. {item.place_historical}</a><span data-mark={mark(findings)}>{findings.length ? findings.length : "–"}</span></li>)}</ol>}
        </li>
        <li><a href="#preview-plates">Plates</a><span data-asks={platesFlagged > 0}>{platesFlagged > 0 ? `${platesFlagged} of ${checks.plates.length} flagged` : checks.plates.length}</span></li>
        <li><a href="#preview-sources">Sources</a><span>{preview.sources.length}</span></li>
        <li><a href="#preview-review">Review</a><span data-asks={issues > 0}>{issues > 0 ? plural(issues, "issue") : "–"}</span></li>
      </ol>
      <p className="preview-index-actions"><a className="desk-btn" href="#revision-request">Request changes</a><a className="desk-btn desk-btn-primary" href="#dossier-compile">Publish into the voyage</a></p>
    </nav>
    <div className="preview-body">
    <section className="preview-checks" id="preview-checks" aria-labelledby="preview-checks-title">
      <h2 id="preview-checks-title">{nothing ? "The checks found nothing to flag." : `The checks flag ${[stopsFlagged && `${stopsFlagged} of ${plural(preview.waypoints.length, "stop")}`, paragraphsFlagged && `${paragraphsFlagged} of ${plural(preview.paragraphs.length, "paragraph")}`, platesFlagged && `${platesFlagged} of ${plural(checks.plates.length, "plate")}`].filter(Boolean).join(", ")}.`}</h2>
      <p>Mechanical checks on this saved version, read from the draft&rsquo;s own records. They open no source: each source is verified against its governed consultation when you prepare the contribution. {nothing ? "No finding is not a verification." : "Flagged items are open below; the rest are folded."}</p>
      {!nothing && <ul className="preview-checks-list">
        {checks.stops.filter(c => c.findings.length).map(({ item, findings }) => <li key={item.id} data-mark={mark(findings)}><a href={`#preview-waypoint-${item.id}`}>Stop {item.sequence} · {item.place_historical}</a><span>{MARK[mark(findings)]} · {plural(findings.length, "finding")}</span></li>)}
        {checks.paragraphs.filter(c => c.findings.length).map(({ item, findings }) => <li key={`p${item.index}`} data-mark={mark(findings)}><a href={`#preview-paragraph-${item.index + 1}`}>Paragraph {item.index + 1}</a><span>{MARK[mark(findings)]} · {plural(findings.length, "finding")}</span></li>)}
        {checks.plates.filter(c => c.findings.length).map(({ item, findings }, i) => <li key={item.receipt_id} data-mark={mark(findings)}><a href="#preview-plates">Plate {i + 1}</a><span>{MARK[mark(findings)]} · {plural(findings.length, "finding")}</span></li>)}
      </ul>}
      {preview.review && checks.unplaced_issues.length > 0 && <p><a href="#preview-review">{plural(checks.unplaced_issues.length, "reviewer issue")}</a> {checks.unplaced_issues.length === 1 ? "names" : "name"} no stop and {checks.unplaced_issues.length === 1 ? "is" : "are"} listed under Review.</p>}
    </section>
    <aside className="preview-note"><p>You are reading one saved version of the agents’ work. New drafts do not change this preview.</p><p>Text, candidate waypoints and image plates appear below only when present in this version. Population sections are not yet produced in this workflow and remain explicitly missing.</p></aside>
    <article className="preview-article" id="preview-text" aria-label="Draft reading edition">
      {preview.paragraphs.map((p, index) => <div key={index} id={`preview-paragraph-${index + 1}`}><p className="preview-paragraph">{p.text}</p><Findings list={checks.paragraphs[index].findings} /><p className="preview-citations">{p.source_ids.length ? p.source_ids.map((id, i) => <span key={id}>{i > 0 && " · "}<a href={`#preview-source-${sourceIndex.get(id)}`}>Source {sourceIndex.get(id)}</a></span>) : "No paragraph source mapping recorded."}</p></div>)}
    </article>
    <section className="preview-section" aria-labelledby="preview-waypoints"><h2 id="preview-waypoints">Candidate waypoint route</h2>
      <p>These are agent-produced candidates, not independently verified geography. Lines connect points in sequence; they are not reconstructed navigation tracks.</p>
      {preview.waypoints_omitted > 0 && <p>{preview.waypoints_omitted} malformed waypoint {preview.waypoints_omitted === 1 ? "record was" : "records were"} omitted from this preview.</p>}
      {preview.waypoints.length === 0 ? <p>No structured waypoint route is stored in this saved version.</p> : <>
        <div className="preview-map-mount"><EditorialWaypointMap waypoints={preview.waypoints} /><p className="preview-citations">Private candidate map · OpenStreetMap attribution is shown on the map.</p></div>
        <ol className="preview-waypoint-list">{checks.stops.map(({ item: waypoint, findings }) => {
          const dates = [waypoint.arrival_date, waypoint.departure_date !== waypoint.arrival_date ? waypoint.departure_date : null].filter(Boolean).join(" → ");
          return <li id={`preview-waypoint-${waypoint.id}`} key={waypoint.id} data-mark={mark(findings)}><details open={findings.length > 0}>
            <summary><h3>{waypoint.sequence}. {waypoint.place_historical}</h3><span className="preview-stop-mark">{MARK[mark(findings)]}</span>
              <span className="preview-citations">{waypoint.latitude.toFixed(5)}, {waypoint.longitude.toFixed(5)} · {waypoint.confidence}{dates ? ` · ${dates}` : " · No date recorded"}</span></summary>
            <Findings list={findings} />
            {waypoint.place_modern && <p>{waypoint.place_modern}</p>}
            {waypoint.date_note && <p>{waypoint.date_note}</p>}
            <p>{waypoint.event}</p><p>{waypoint.coordinate_note}</p>
            {waypoint.uncertainty && <p><strong>Uncertainty:</strong> {waypoint.uncertainty}</p>}
            <p className="preview-citations">{waypoint.source_ids.map((id, index) => <span key={id}>{index > 0 && " · "}<a href={`#preview-source-${sourceIndex.get(id)}`}>Source {sourceIndex.get(id) ?? "not listed"}</a></span>)}</p>
          </details></li>;
        })}</ol>
      </>}
    </section>
    <section className="preview-section" aria-labelledby="preview-plates"><h2 id="preview-plates">Image plates</h2>
      {!preview.images ? <p>No captioned image selection is stored for this plan run.</p> : <>
        <p>Selected by the Photo editor from governed Wikimedia Commons consultations and captioned from Commons metadata only: neither agent saw the images. The date shown is the one recorded on Commons, which is often a reproduction or upload date, not proof of when the image was made.</p>
        {preview.images.omitted > 0 && <p>{preview.images.omitted} malformed image {preview.images.omitted === 1 ? "record was" : "records were"} omitted from this preview.</p>}
        {preview.images.plates.length === 0 ? <p>The Photo editor selected no image for this run.</p> :
          <ol className="preview-plates">{preview.images.plates.map((plate, index) => <li key={plate.receipt_id}>
            <Findings list={checks.plates[index].findings} />
            <figure className="preview-plate">
              <div className="preview-plate-mount">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={plate.src} alt={plate.alt_text} loading="lazy" width={plate.width ?? undefined} height={plate.height ?? undefined} />
              </div>
              <figcaption>
                <p className="preview-plate-cap">{plate.caption}</p>
                <p className="preview-citations preview-plate-prov">
                  <span>Commons date {plate.date_original ?? "not recorded"}</span>
                  <span>{plate.artist ?? "Maker not recorded"}</span>
                  {plate.credit && <span>{plate.credit}</span>}
                  <span>{plate.licence_url ? <a href={plate.licence_url} target="_blank" rel="noreferrer noopener">{plate.licence}</a> : plate.licence}</span>
                  <span><a href={plate.page_url} target="_blank" rel="noreferrer noopener">Commons file</a></span>
                </p>
                <p className="preview-plate-note">Photo editor judgment: {depictions[plate.depiction]}</p>
              </figcaption>
            </figure>
          </li>)}</ol>}
        <p>{preview.images.review ? `${verdicts[preview.images.review.verdict]}.` : "No completed agent review is recorded for these captions."} This is not publication authorization.</p>
        {preview.images.review && preview.images.review.issues.length > 0 && <ul>{preview.images.review.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}
      </>}
    </section>
    <section className="preview-section" aria-labelledby="preview-sources"><h2 id="preview-sources">Sources used in this draft</h2>{preview.sources.length ? <ol>{preview.sources.map((source, index) => <li id={`preview-source-${index + 1}`} key={source.id}>{source.href ? <a href={source.href} target="_blank" rel="noreferrer noopener">{source.title}</a> : source.title}<p className="preview-citations">{source.rights}</p></li>)}</ol> : <p>No source records are available for this saved draft.</p>}</section>
    <section className="preview-section" aria-labelledby="preview-review"><h2 id="preview-review">Review of this version</h2><p>{preview.review ? `${verdicts[preview.review.verdict]}.` : "No completed agent review is recorded for this draft."} This is not publication authorization.</p>{preview.review && preview.review.issues.length > 0 && <ul>{preview.review.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}</section>
    </div></div>
  </TitlePage>;
}
