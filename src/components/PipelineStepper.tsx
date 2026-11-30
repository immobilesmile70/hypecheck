import { Check } from "lucide-react";
import type { AuditClient } from "@/hooks/useAuditStream";
import { sourceNames } from "./auditDisplay";
import { hasReportedEvidence } from "./EvidenceCards";

const stageNames: Record<string, string> = {
  ingest: "Identify input", router: "Choose sources", synthesize: "Compare evidence",
};

export function PipelineStepper({ audit }: { audit: AuditClient }) {
  const { routerPlan, status } = audit;
  const stages = audit.stages.filter(step => {
    if (step.status !== "running" && step.status !== "done") return false;
    if (!step.source || !audit.report) return true;
    return hasReportedEvidence(audit.report, step.source);
  });
  if (!stages.length) return null;
  const log = <div className="pipeline-body">
    {routerPlan && <div className="api-list"><b className="tag accent">{routerPlan.entityType}</b>
      {routerPlan.selectedApis.filter(source => audit.report ? hasReportedEvidence(audit.report, source) :
        stages.some(step => step.source === source)).map(source =>
        <span className="tag" key={source}>{sourceNames[source]}</span>)}</div>}
    <ol>{stages.map(step => {
      return <li key={step.stage + (step.source ?? "")} className={"stage " + step.status}>
        {step.status === "done" ? <Check size={16}/> : <svg className="stage-arc" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="var(--rule)" strokeWidth="3"/>
          <circle className="arc-segment" cx="12" cy="12" r="9" stroke="var(--lime)" strokeWidth="3" strokeLinecap="round" strokeDasharray="24 34"/>
        </svg>}<b>{step.source ? sourceNames[step.source] : stageNames[step.stage] ?? step.stage}</b>
        <span>{step.detail}</span><small>{step.status}</small>
      </li>;
    })}</ol>
  </div>;
  if (status === "complete") return <details className="pipeline"><summary>Audit activity <small>{stages.length} {stages.length === 1 ? "stage" : "stages"}</small></summary>{log}</details>;
  return <section className="pipeline" aria-live="polite"><h2>Audit activity</h2>{log}</section>;
}
