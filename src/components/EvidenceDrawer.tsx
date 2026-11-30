"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { AuditReport, SourceKey } from "@/types/audit";
import { sourceNames } from "./auditDisplay";

const evidenceTabs = [
  ["flipkart", "Flipkart"], ["myntra", "Myntra"], ["maps", "Maps"], ["youtube", "YouTube"],
  ["x", "X"], ["reddit", "Reddit"], ["aiOverview", "AI Overview"], ["amazon", "Amazon"],
] as const;

export function EvidenceDrawer({ report }: { report: AuditReport }) {
  const hasAmazon = Boolean(report.rawEvidence.amazon?.length);
  const tabs = evidenceTabs.filter(([key]) => key !== "amazon" || hasAmazon);
  const [selected, select] = useState(() => Math.max(0, tabs.findIndex(([key]) => {
    const records = report.rawEvidence[key];
    return Array.isArray(records) ? records.length > 0 : records != null;
  })));
  const id = useId();
  const [key, label] = tabs[selected];
  const raw = report.rawEvidence[key];
  return <section className="evidence"><h3>Source health</h3>
    <ul className="health-grid">{(Object.keys(sourceNames) as SourceKey[]).map(source => {
      const health = report.sourceStatus[source];
      if (!health || (source === "amazon" && health.status === "skipped" && !hasAmazon)) return null;
      const { status, count, note } = health;
      return <li key={source}><div><b>{sourceNames[source]}</b><span className={"tag health-" + status}>{status}</span></div>
        <small>{count} {count === 1 ? "record" : "records"}{note && " · " + note}</small></li>;
    })}</ul>
    <details className="raw"><summary>Raw evidence <ChevronDown size={17}/></summary>
      <div role="tablist" aria-label="Evidence source" className="raw-tabs">{tabs.map(([tabKey, title], index) =>
        <button type="button" key={tabKey} id={id + tabKey} role="tab" aria-selected={index === selected}
          aria-controls={id + "-panel"} tabIndex={index === selected ? 0 : -1} onClick={() => select(index)}
          onKeyDown={event => {
            let next: number;
            if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
            else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = tabs.length - 1;
            else return;
            event.preventDefault();
            select(next);
            document.getElementById(id + tabs[next][0])?.focus();
          }}>{title}</button>)}</div>
      <div role="tabpanel" id={id + "-panel"} aria-labelledby={id + key} tabIndex={0} className="raw-panel">
        {raw == null || (Array.isArray(raw) && !raw.length)
          ? <p>No {label} records were returned for this audit.</p>
          : <pre>{JSON.stringify(raw, null, 2)}</pre>}
      </div>
    </details>
  </section>;
}
