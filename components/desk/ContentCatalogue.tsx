"use client";
import { deskHref } from "@/lib/deskPlaces";

import { useEffect, useState } from "react";
import {
  contentSummary, filterProjects, projectNextStep, projectStatus,
  type DeskContent,
} from "@/lib/deskContent";

/* The content catalogue, in the desk's night register: the atlas as a figure,
   the projects by state as three figures that are also filters, then the
   list. Tokens only. Its stylesheets (DeskHome.css, ContentCatalogue.css) are
   imported where it is mounted, so the component stays loadable in a plain
   node test. */

type Filters = { kind: "projects" | "voyages"; query: string; status: string };
const DEFAULTS: Filters = { kind: "projects", query: "", status: "all" };

function readFilters(): Filters {
  if (typeof window === "undefined") return DEFAULTS;
  const params = new URLSearchParams(window.location.search);
  const status = params.get("contentStatus") ?? "all";
  return {
    kind: params.get("contentKind") === "voyages" ? "voyages" : "projects",
    query: params.get("contentQuery") ?? "",
    status: ["all", "open", "claimed", "done"].includes(status) ? status : "all",
  };
}

export default function ContentCatalogue({ data, loading, error, onRetry }: {
  data: DeskContent | null;
  loading: boolean;
  error: string;
  onRetry?: () => void;
}) {
  const [filters, setFilters] = useState<Filters>(DEFAULTS);
  useEffect(() => {
    setFilters(readFilters());
    const onBack = () => setFilters(readFilters());
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  function change(next: Filters, replace = false) {
    setFilters(next);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", "content");
    params.set("contentKind", next.kind);
    if (next.query) params.set("contentQuery", next.query); else params.delete("contentQuery");
    if (next.status !== "all") params.set("contentStatus", next.status); else params.delete("contentStatus");
    window.history[replace ? "replaceState" : "pushState"](null, "", `${window.location.pathname}?${params}`);
  }

  if (loading) return <section className="ec-catalogue desk-night"><p className="cat-note" role="status">Loading the content catalogue…</p></section>;
  if (error) return <section className="ec-catalogue desk-night"><div className="ec-error" role="alert"><p>{error}</p>{onRetry && <button type="button" className="cat-ghost" onClick={onRetry}>Retry catalogue</button>}</div></section>;
  if (!data) return <section className="ec-catalogue desk-night"><p className="cat-note">The content catalogue has not been loaded.</p></section>;

  const summary = contentSummary(data);
  const projects = filterProjects(data.projects, filters.query, filters.status);
  const needle = filters.query.trim().toLocaleLowerCase();
  const voyages = data.voyages.filter((v) => `${v.title} ${v.slug} ${v.navigator}`.toLocaleLowerCase().includes(needle));
  const showing = filters.kind === "projects" ? projects.length : voyages.length;

  return <section className="ec-catalogue desk-night" aria-label="Content catalogue">
    <header className="cat-head">
      <div>
        <p className="desk-verb">Content</p>
        <h1 className="cat-count" aria-label={`${summary.figure} ${summary.line}`}>
          <span className="cat-figure" data-quiet={summary.quiet} aria-hidden="true">{summary.figure}</span>
          <span className="cat-line" aria-hidden="true">{summary.line}</span>
        </h1>
      </div>
      {/* The projects by state. Each figure is also the filter that shows them. */}
      <ul className="cat-states" aria-label="Projects by state">{summary.states.map(state => <li key={state.key}>
        <button type="button" aria-pressed={filters.kind === "projects" && filters.status === state.key} data-state={state.key} onClick={() => change({ ...filters, kind: "projects", status: state.key })}>
          <b>{state.count}</b><span>{state.label}</span>
        </button>
      </li>)}</ul>
    </header>

    <div className="cat-bar">
      <div className="cat-tabs" aria-label="Content type">
        <button type="button" aria-pressed={filters.kind === "projects"} onClick={() => change({ ...filters, kind: "projects" })}>Projects <span>{data.projects.length}</span></button>
        <button type="button" aria-pressed={filters.kind === "voyages"} onClick={() => change({ ...filters, kind: "voyages", status: "all" })}>Published voyages <span>{data.voyages.length}</span></button>
      </div>
      <label className="cat-search"><span>Search by title, author or reference</span><input className="desk-input" type="search" value={filters.query} placeholder="Title or reference" onChange={(e) => change({ ...filters, query: e.target.value }, true)} /></label>
      {(filters.query || filters.status !== "all") && <button type="button" className="cat-ghost" onClick={() => change({ ...DEFAULTS, kind: filters.kind })}>Clear filters</button>}
    </div>
    <p className="ec-meta cat-showing" role="status">{showing} matching {filters.kind}{filters.kind === "projects" && filters.status !== "all" ? `, ${summary.states.find(s => s.key === filters.status)?.label.toLowerCase()}` : ""}</p>

    {filters.kind === "projects" ? <>
      {!data.proposalLinksAvailable && <p className="ec-notice">Proposal-to-project links are unavailable until the project-link migration is applied. Existing work remains listed below.</p>}
      {projects.length === 0 && <p className="cat-note">{data.projects.length ? "No projects match these filters." : "No editorial projects are recorded yet."}</p>}
      <div className="cat-list">{projects.map((project) => <details className="cat-record" key={project.id} data-state={project.status}>
        <summary>
          <span className="cat-record-main"><span className="cat-title">{project.title}</span><span className="ec-meta">Project #{project.id} · {project.kind} · {project.claimed_by ?? "No author assigned"}</span></span>
          <span className="cat-state">{projectStatus(project)}</span>
        </summary>
        <div className="cat-record-body"><p className="cat-next">{projectNextStep(project)}</p><p className="ec-prose">{project.description ?? "No project brief is recorded."}</p>
          <p className="ec-meta">Drafts are not yet linked to projects. This record cannot establish which drafts or published content belong to it.</p>
          <div className="ec-actions">{project.status !== "done" && <a href="/contribute">Find work in the Chartroom</a>}{project.source_submission_id != null && <a href={deskHref("voyages", "needs-you", { submission: String(project.source_submission_id) })}>Open source proposal #{project.source_submission_id}</a>}</div>
        </div>
      </details>)}</div>
    </> : <>
      {voyages.length === 0 && <p className="cat-note">No published voyages match this search.</p>}
      <ul className="cat-voyages">{voyages.map((voyage) => <li key={voyage.slug}><a className="cat-voyage" href={voyage.href}>
        <span className="cat-title">{voyage.title}</span>
        <span className="cat-voyage-who">{voyage.navigator}, {voyage.years}</span>
        <span className="ec-meta">{voyage.slug}</span>
      </a></li>)}</ul>
    </>}
    <p className="ec-meta cat-foot">Projects describe work to do. Published voyages are listed from the atlas. An approved contribution is not proof that a voyage is online.</p>
  </section>;
}
