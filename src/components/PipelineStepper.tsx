import { Check, CircleAlert, LoaderCircle, Minus } from "lucide-react";
import type { AuditClient } from "@/hooks/useAuditStream";
import { sourceNames } from "./auditDisplay";

const stageNames: Record<string, string> = {
  ingest: "Identify input", router: "Choose sources", synthesize: "Compare evidence",
};

export function PipelineStepper({ audit }: { audit: AuditClient }) {
  const { stages, routerPlan, status } = audit;
  const log = <div className="pipeline-body">
    {routerPlan && <div className="api-list"><b className="tag accent">{routerPlan.entityType}</b>
      {routerPlan.selectedApis.map(api => <span className="tag" key={api}>{sourceNames[api]}</span>)}</div>}
    <ol>{stages.map(step => {
      const Icon = { running: LoaderCircle, done: Check, skipped: Minus, error: CircleAlert }[step.status];
      return <li key={step.stage + (step.source ?? "")} className={"stage " + step.status}>
        <Icon size={16} /><b>{step.source ? sourceNames[step.source] : stageNames[step.stage] ?? step.stage}</b>
        <span>{step.detail}</span><small>{step.status}</small>
      </li>;
    })}</ol>
    {!stages.length && <p>{status === "uploading" ? "Uploading your screenshot…" : "Connecting to the audit stream…"}</p>}
  </div>;
  if (status === "complete") return <details className="pipeline"><summary>Audit activity <small>{stages.length} stages</small></summary>{log}</details>;
  if (!stages.length && status !== "uploading" && status !== "streaming") return null;
  return <section className="pipeline" aria-live="polite"><h2>Audit activity</h2>{log}</section>;
}
