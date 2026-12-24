"use client";
import { deskHref } from "@/lib/deskPlaces";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { EditorialAgent, TeamRole } from "@/lib/editorialTeam";
import { EDITORIAL_SPECIALISTS } from "@/lib/editorialSpecialists";
import { cannotRun, crewSummary, modelUse } from "@/lib/deskCrew";
import "./DeskHome.css";
import "./AgentTeam.css";

type Role = TeamRole;
export type TeamAgent = EditorialAgent;
export type AgentTeamData = {
  agents: TeamAgent[];
  models: { id: string }[];
  gateway: { status: "ready" | "not-configured" | "unavailable" };
  execution: "not-observed";
};
type Draft = Omit<TeamAgent, "created_at" | "version"> & { expected_version: number };
const ROLES: Record<Role, { label: string; description: string }> = {
  coordinator: { label: "Coordinator", description: "Organises work and identifies the next step." },
  research: { label: "Researcher", description: "Collects and compares historical and geographical sources." },
  writer: { label: "Writer", description: "Combines the collected material into a sourced draft." },
  reviewer: { label: "Reviewer", description: "Checks a draft and reports issues that need correction." },
};
const blank = (): Draft => ({ agent_key: `agent-${crypto.randomUUID()}`, expected_version: 0, name: "", role: "research", model: "", instructions: "", enabled: false, specialty: null });
const draftOf = (agent: TeamAgent): Draft => ({ agent_key: agent.agent_key, expected_version: agent.version, name: agent.name, role: agent.role, model: agent.model, instructions: agent.instructions, enabled: agent.enabled, specialty: agent.specialty ?? null });

function errorMessage(code: unknown, fallback: string): string {
  if (code === "conflict") return "Another version was saved. Your changes are still here. Reload the saved configuration before editing again.";
  if (code === "idempotency-conflict") return "This save request conflicts with an earlier request. Edit the configuration before saving again.";
  if (code === "model-unavailable") return "The model is no longer available through Limen. Choose an available model or save the configuration as paused.";
  if (code === "gateway-unavailable" || code === "gateway-not-configured") return "Limen is not available. You can save a paused configuration; model access must be verified before enabling it.";
  if (code === "specialty-role-mismatch") return "Choose a role compatible with the saved editorial specialty.";
  if (code === "specialist-handler-not-implemented") return "This specialist cannot run yet. Save it as paused until its tools are implemented.";
  if (code === "team-unavailable") return "Agent configuration is not available yet. The team database setup must be completed before configurations can be saved.";
  return fallback;
}

/** The specialty, when it says something the name does not already say. */
function specialtyNote(agent: TeamAgent): string {
  if (!agent.specialty) return "";
  const label = EDITORIAL_SPECIALISTS.find(s => s.id === agent.specialty)?.label || agent.specialty;
  return label.toLowerCase() === agent.name.trim().toLowerCase() ? "" : `, ${label}`;
}

export default function AgentTeam({ initialData }: { initialData?: AgentTeamData }) {
  const [data, setData] = useState<AgentTeamData | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [specialtyId, setSpecialtyId] = useState("");
  const [saveError, setSaveError] = useState("");
  const [message, setMessage] = useState("");
  const requestId = useRef<string | null>(null);
  const loadSequence = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
  const formKey = form?.agent_key;
  /* The form opens under the roster; bring it to the editor rather than leave it below the fold. */
  useEffect(() => { if (formKey) formRef.current?.scrollIntoView({ block: "start" }); }, [formKey]);

  const load = useCallback(async (): Promise<AgentTeamData | null> => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/desk/team", { cache: "no-store" });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(response.status === 401 ? "Your editor session has ended. Return to the Desk and sign in." : errorMessage(body?.code ?? body?.error, "Could not load the team. Please retry."));
      if (!body || !Array.isArray(body.agents) || !Array.isArray(body.models) || !body.gateway) throw new Error("Could not read the team configuration. Please retry.");
      if (sequence !== loadSequence.current) return null;
      setData(body);
      return body as AgentTeamData;
    } catch (error) {
      if (sequence === loadSequence.current) setLoadError(error instanceof Error ? error.message : "Could not load the team. Please retry.");
      return null;
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialData) void load();
    return () => { loadSequence.current++; };
  }, [initialData, load]);

  function open(agent?: TeamAgent) {
    requestId.current = null;
    setSaveError("");
    setMessage("");
    setSpecialtyId(agent?.specialty ?? "");
    setForm(agent ? draftOf(agent) : blank());
  }

  function update(patch: Partial<Draft>) {
    requestId.current = null;
    setSaveError("");
    setForm(current => current ? { ...current, ...patch } : null);
  }

  const specialty = EDITORIAL_SPECIALISTS.find(item => item.id === specialtyId);
  const plannedSpecialty = specialty?.implementation === "planned";
  function applySpecialty(id: string) {
    setSpecialtyId(id);
    const template = EDITORIAL_SPECIALISTS.find(item => item.id === id);
    if (!template) { update({ specialty: null }); return; }
    update({ name: template.label, role: template.role, instructions: template.instructions, enabled: false, specialty: template.id });
  }

  const gatewayReady = data?.gateway.status === "ready";
  const modelAvailable = !!form && !!data?.models.some(model => model.id === form.model);
  const canSave = !!form && /^[a-z0-9][a-z0-9-]{1,79}$/.test(form.agent_key) && !!form.name.trim() && !!form.model.trim() && !!form.instructions.trim() && (!form.enabled || (gatewayReady && modelAvailable && !plannedSpecialty));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || saving || !canSave) return;
    requestId.current ??= crypto.randomUUID();
    setSaving(true);
    setSaveError("");
    setMessage("");
    try {
      const response = await fetch("/api/desk/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, request_id: requestId.current }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.result) {
        setSaveError(response.status === 401 ? "Your editor session has ended. Return to the Desk and sign in. Your changes remain in this form." : errorMessage(body?.code ?? body?.error, "Could not save the configuration. Your changes are still here; retrying will reuse the same save request."));
        return;
      }
      setForm(null);
      requestId.current = null;
      setMessage(`Configuration saved as version ${body.result.version}. Use Proposals & projects to commission work.`);
      await load();
    } catch {
      setSaveError("The save response was not received. Your changes are still here; retrying will reuse the same save request.");
    } finally {
      setSaving(false);
    }
  }

  async function reloadSelected() {
    const key = form?.agent_key;
    const latest = await load();
    const agent = latest?.agents.find(candidate => candidate.agent_key === key);
    if (agent) open(agent);
    else if (latest) setSaveError("No saved configuration was found for this agent. Your changes remain in the form; you can retry saving.");
  }

  const summary = data && crewSummary(data.agents);
  const limen = data ? ({ ready: "catalogue read", "not-configured": "not configured", unavailable: "unavailable" }[data.gateway.status]) : "not checked";

  return (
    <section className="agent-team desk-night" aria-label="Editorial agent team">
      <header className="crew-head">
        <div>
          <p className="desk-verb">Crew</p>
          <h1 className="crew-count" aria-label={summary ? `${summary.figure} ${summary.line}` : "Agent team"}>
            <span className="crew-figure" data-quiet={summary?.quiet ?? true} aria-hidden="true">{summary?.figure ?? "–"}</span>
            <span className="crew-line" aria-hidden="true">{summary?.line ?? (loading ? "Reading the team" : "The team could not be read")}</span>
          </h1>
          {summary && <p className="crew-detail">{summary.detail}</p>}
        </div>
        <div className="crew-actions">
          <button type="button" className="crew-go" disabled={!data || saving} onClick={() => open()}>Create agent</button>
          <button type="button" className="crew-ghost" disabled={loading || saving} onClick={() => void load()}>Check again</button>
        </div>
      </header>
      {message && <p className="ec-notice" role="status">{message}</p>}
      {loadError && <p className="ec-error" role="alert">{loadError}</p>}
      {loading && !data && <p role="status" className="crew-note">Loading team configuration…</p>}

      {!!data?.agents.length && <ul className="crew-roster" aria-label="Configured agents">
        {data.agents.map(agent => {
          const blocked = cannotRun(agent, data.models, gatewayReady);
          return <li className="crew-member" key={agent.agent_key} data-editing={form?.agent_key === agent.agent_key}>
            <span className="crew-initial" aria-hidden="true">{agent.name.trim().charAt(0).toUpperCase()}</span>
            <h2 className="crew-name">{agent.name}</h2>
            <p className="crew-role">{ROLES[agent.role]?.label ?? agent.role}{specialtyNote(agent)}</p>
            <p className="ec-meta">{agent.model} · v{agent.version}</p>
            <p className="crew-states">
              <span className="crew-state" data-state={agent.enabled ? "enabled" : "paused"}>{agent.enabled ? "Enabled" : "Paused"}</span>
              {blocked && <span className="crew-state" data-state="blocked">Model not in Limen</span>}
            </p>
            <button type="button" className="crew-edit" disabled={saving} onClick={() => open(agent)} aria-label={`Edit ${agent.name}`}>Edit</button>
          </li>;
        })}
      </ul>}

      {form && <form className="agent-team-form" ref={formRef} onSubmit={save} aria-labelledby="agent-team-form-title">
        <h2 id="agent-team-form-title">{form.expected_version ? `Edit ${form.name || "agent"}` : "Create agent"}</h2>
        <p>{form.expected_version ? `Save a new version after version ${form.expected_version}. Earlier configurations remain recorded.` : "New agents start paused. Define the agent’s responsibility, model and instructions."}</p>
        <fieldset disabled={saving}>
          <legend className="agent-team-legend">Agent configuration</legend>
          {<div>
            <label htmlFor="team-agent-specialty">Editorial specialty
              <select className="desk-input" id="team-agent-specialty" value={specialtyId} onChange={event => applySpecialty(event.target.value)} aria-describedby="team-agent-specialty-help">
                <option value="" disabled={!!form.expected_version && !!form.specialty}>Custom configuration</option>
                {EDITORIAL_SPECIALISTS.map(template => <option key={template.id} value={template.id}>{template.label}{template.implementation === "planned" ? " — planned tools" : ""}</option>)}
              </select>
            </label>
            <p id="team-agent-specialty-help">The specialty is saved with this configuration version. Selecting one fills the name, role and instructions below. Choosing another replaces those fields and pauses the configuration. The model remains your choice. Templates do not register tools or grant capabilities.</p>
            {specialty && <p className="ec-notice" role="status">{plannedSpecialty ? "Specialist tool integration is planned. Save this as a paused configuration draft; its specialized work is not executable yet." : specialty.implementation === "preparation" ? "This coordinator prepares editorial plans in Proposals & projects. Enabling its configuration does not start a worker or dispatch tasks." : "This template uses an existing editorial handler. Execution still requires an assigned task, the worker and an authorized model route."}</p>}
          </div>}
          <div className="agent-team-fields">
            <label htmlFor="team-agent-name">Name
              <input className="desk-input" id="team-agent-name" required maxLength={120} value={form.name} onChange={event => update({ name: event.target.value })} />
            </label>
            <label htmlFor="team-agent-role">Role
              <select className="desk-input" id="team-agent-role" disabled={!!specialtyId} value={form.role} onChange={event => update({ role: event.target.value as Role })}>
                {Object.entries(ROLES).map(([role, entry]) => <option value={role} key={role}>{entry.label}</option>)}
              </select>
              <span>{ROLES[form.role].description}</span>
            </label>
            <label htmlFor="team-agent-model">Model
              {gatewayReady && !!data?.models.length ? <select className="desk-input" id="team-agent-model" required value={form.model} onChange={event => update({ model: event.target.value })}>
                <option value="">Choose a model from Limen</option>
                {form.model && !modelAvailable && <option value={form.model}>{form.model} — unavailable</option>}
                {data.models.map(model => <option value={model.id} key={model.id}>{model.id}</option>)}
              </select> : <input className="desk-input" id="team-agent-model" required maxLength={200} value={form.model} onChange={event => update({ model: event.target.value })} aria-describedby="team-agent-model-help" />}
              <span className="ec-meta" id="team-agent-model-help">{!gatewayReady ? "Limen is not available. Enter a planned model alias and keep this configuration paused. Model access has not been verified." : !data?.models.length ? "No models are visible through this Limen key. You can save a planned model alias as a paused configuration." : form.model && !modelAvailable ? "This saved model is not currently available. Choose another model or pause the configuration before saving." : "Model availability does not authorize execution; Limen policy still applies."}</span>
            </label>
          </div>
          <label htmlFor="team-agent-instructions">Specific instructions
            <textarea className="desk-input agent-team-instructions" id="team-agent-instructions" required rows={10} maxLength={12000} value={form.instructions} onChange={event => update({ instructions: event.target.value })} aria-describedby="team-agent-instructions-help" />
            <span id="team-agent-instructions-help">Describe this agent’s responsibility and expected result. Instructions do not grant tools, change source rules or authorize publication.</span>
          </label>
          <label className="agent-team-enabled" htmlFor="team-agent-enabled">
            <input type="checkbox" id="team-agent-enabled" checked={form.enabled} disabled={plannedSpecialty || (!form.enabled && (!gatewayReady || !modelAvailable))} onChange={event => update({ enabled: event.target.checked })} />
            Enable this configuration for future work
          </label>
          <p className="ec-meta">An enabled configuration is not a running agent. Follow assigned work in Proposals & projects.</p>
          {saveError && <p className="ec-error" role="alert">{saveError}</p>}
          <div className="ec-actions">
            <button className="crew-go" type="submit" disabled={!canSave || saving}>{saving ? "Saving…" : "Save configuration"}</button>
            <button className="crew-ghost" type="button" onClick={() => { setForm(null); setSaveError(""); }}>Cancel</button>
            {saveError && <button className="crew-ghost" type="button" onClick={() => void reloadSelected()}>Reload saved configuration</button>}
          </div>
        </fieldset>
      </form>}
      {data && <section className="crew-limen" aria-labelledby="crew-limen-title">
        <div className="crew-band-head">
          <h2 className="desk-verb" id="crew-limen-title">Limen</h2>
          <p>Model gateway: {limen}. A listed model can be chosen; Limen policy still decides each run.</p>
        </div>
        {modelUse(data.agents, data.models).length === 0
          ? <p className="crew-note">{gatewayReady ? "No model is visible through this Limen key." : "The catalogue was not read, so no model can be confirmed."}</p>
          : <ul className="crew-models">{modelUse(data.agents, data.models).map(model => <li key={model.id} data-listed={model.listed}>
            <span className="crew-model-id">{model.id}</span>
            <span className="crew-model-use">{model.agents.length ? model.agents.join(", ") : "Not used by any agent"}</span>
            <span className="crew-model-state">{model.listed ? "listed" : gatewayReady ? "not listed" : "not confirmed"}</span>
          </li>)}</ul>}
        <p className="ec-meta crew-foot">Saving or enabling a configuration starts nothing and publishes nothing. Work is commissioned under <a href={deskHref("voyages", "under-way", undefined, "projects")}>Voyages, under way</a>; worker heartbeats are on <a href={deskHref("today")}>Today</a>.</p>
      </section>}

    </section>
  );
}
