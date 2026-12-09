/* The projects page, as data: what the page opens with and the stages it can
   be filtered by are derived here from the same list the rows are drawn from. */

type Staged = { pipeline: { state: string } | null };
export type ProjectStage = "not-started" | "researching" | "writing" | "reviewing" | "yours" | "other";

/** The stage a project stands in. A draft awaiting the editor and a project asking for attention are both the editor's. */
export function projectStage(project: Staged): ProjectStage {
  const state = project.pipeline?.state;
  if (!state) return "not-started";
  if (state === "awaiting-editor" || state === "attention") return "yours";
  return state === "researching" || state === "writing" || state === "reviewing" ? state : "other";
}

const LABEL: Record<ProjectStage, string> = { "not-started": "Not started", researching: "Research", writing: "Draft", reviewing: "Crew review", yours: "With you", other: "Other state" };

export type ProjectsSummary = { figure: string; line: string; detail: string; quiet: boolean; stages: { key: ProjectStage; label: string; count: number }[] };

/** The figure is the projects that wait for the editor. A stage nobody stands in is still shown, as a zero; "other" only when it is not empty. */
export function projectsSummary(projects: Staged[]): ProjectsSummary {
  const at = (key: ProjectStage) => projects.filter(p => projectStage(p) === key).length;
  const yours = at("yours");
  const keys: ProjectStage[] = ["not-started", "researching", "writing", "reviewing", "yours"];
  if (at("other") > 0) keys.push("other");
  return {
    figure: String(yours),
    line: yours === 0 ? "No project waits for you." : `${yours === 1 ? "project waits" : "projects wait"} for you`,
    detail: projects.length === 0 ? "No editorial project is recorded yet." : `${projects.length} ${projects.length === 1 ? "project" : "projects"} in all.`,
    quiet: yours === 0,
    stages: keys.map(key => ({ key, label: LABEL[key], count: at(key) })),
  };
}
