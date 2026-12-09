"use client";
import { useState } from "react";
import type { PromptKey } from "@/lib/promptRegistry";
import { promptRows, promptsSummary, recordDay, type PromptRecord } from "@/lib/deskPrompts";

/* The prompt registry in the night register: every prompt is one closed row
   saying its version and when it last changed; opening one shows the text to
   edit. Append-only, so the action publishes a new version and the earlier
   ones stay below as a record. Styled by PromptRoom.css, imported where this
   is mounted. */
type Draft = { body: string; notes: string };

export default function PromptRoom({ versions, busy = false, onSave }: {
  versions: PromptRecord[]; busy?: boolean; onSave?: (key: PromptKey, body: string, notes: string) => void;
}) {
  const [drafts, setDrafts] = useState<Partial<Record<PromptKey, Draft>>>({});
  const s = promptsSummary(versions);
  return <section className="prm">
    <header className="prm-head">
      <h1 className="desk-verb">System prompts</h1>
      <p className="prm-count"><span className="prm-figure" data-quiet={s.quiet}>{s.figure}</span><span className="prm-line">{s.line}</span></p>
      {s.detail && <p className="prm-detail">{s.detail}</p>}
    </header>
    <div className="prm-list">
      {promptRows(versions).map(({ key, label, current, earlier }) => {
        const draft = drafts[key] ?? { body: current?.body ?? "", notes: "" };
        const set = (patch: Partial<Draft>) => setDrafts(d => ({ ...d, [key]: { ...draft, ...patch } }));
        const changed = current ? draft.body !== current.body : draft.body.trim().length > 0;
        const next = (current?.version ?? 0) + 1;
        return <details key={key} className="prm-row" data-changed={changed} data-missing={!current}>
          <summary>
            <span className="prm-title">{label}</span>
            <span className="prm-meta">
              {changed ? <span className="prm-unsaved">Unpublished changes</span> : null}
              {current ? <>v{current.version} · {recordDay(current.created_at)}</> : "No version yet"}
            </span>
          </summary>
          <div className="prm-body">
            {current?.notes && <p className="prm-why">{current.notes}</p>}
            <label className="prm-field"><span>Prompt text</span>
              <textarea className="desk-input" rows={12} value={draft.body} onChange={e => set({ body: e.target.value })} />
            </label>
            <label className="prm-field"><span>Why this change (recorded permanently)</span>
              <input className="desk-input" value={draft.notes} onChange={e => set({ notes: e.target.value })} />
            </label>
            <div className="prm-actions">
              <button className="desk-btn desk-btn-primary" type="button" disabled={busy || !onSave || !changed || !draft.body.trim()}
                onClick={() => { onSave?.(key, draft.body, draft.notes); setDrafts(d => ({ ...d, [key]: { body: draft.body, notes: "" } })); }}>
                Publish as v{next}
              </button>
              {changed && current && <button className="desk-btn" type="button" disabled={busy} onClick={() => setDrafts(d => ({ ...d, [key]: undefined }))}>Discard changes</button>}
            </div>
            {earlier.length > 0 && <details className="prm-earlier">
              <summary>Earlier versions ({earlier.length})</summary>
              {earlier.map(v => <details key={v.id} className="prm-old">
                <summary><span className="prm-meta">v{v.version} · {recordDay(v.created_at)}{v.created_by ? ` · ${v.created_by}` : ""}</span>{v.notes && <span className="prm-old-why">{v.notes}</span>}</summary>
                <pre>{v.body}</pre>
              </details>)}
            </details>}
          </div>
        </details>;
      })}
    </div>
  </section>;
}
