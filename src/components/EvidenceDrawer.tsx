"use client";
import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { AuditReport, SourceKey } from "@/types/audit";
import { sourceNames } from "./auditDisplay";
import { buildCards, EvidenceCardView } from "./EvidenceCards";

const sources = [
  ["amazon", "amazon"], ["flipkart", "flipkart"], ["myntra", "myntra"], ["swiggy_instamart", "instamart"],
  ["google_maps", "maps"], ["youtube", "youtube"], ["x", "x"], ["google_reddit", "reddit"], ["google_ai_overview", "aiOverview"],
] as const;

export function EvidenceDrawer({ report }: { report: AuditReport }) {
  const [selection, select] = useState<SourceKey>();
  const id = useId();
  const tabs = sources.flatMap(([source, key]) => {
    const status = report.sourceStatus[source]?.status;
    if (status !== "ok" && status !== "cached") return [];
    const raw = report.rawEvidence[key];
    const records = Array.isArray(raw) ? raw : [raw];
    const cards = buildCards(source, source === "amazon" ? [report.rawEvidence.amazonListing, ...records] : records);
    return cards.length ? [{ source, cards }] : [];
  });
  const active = tabs.find(tab => tab.source === selection) ?? tabs[0];
  const health = (Object.keys(sourceNames) as SourceKey[]).filter(source => {
    const info = report.sourceStatus[source];
    return info && (info.status === "ok" || info.status === "cached") &&
      (info.count > 0 || tabs.some(tab => tab.source === source));
  });
  if (!health.length && !active) return null;
  return <section className="evidence">
    {health.length > 0 && <><h3>Source health</h3><ul className="health-grid">{health.map(source => {
      const { status, count, note } = report.sourceStatus[source];
      return <li key={source}><div><b>{sourceNames[source]}</b><span className={"tag health-" + status}>{status}</span></div>
        <small>{count > 0 ? count + (count === 1 ? " record" : " records") : "Evidence available"}{note && " · " + note}</small></li>;
    })}</ul></>}
    {active && <details className="raw"><summary>Source evidence <ChevronDown size={17}/></summary>
      <div role="tablist" aria-label="Evidence source" className="raw-tabs">{tabs.map(({ source }, index) =>
        <button type="button" key={source} id={id + source} role="tab" aria-selected={active.source === source}
          aria-controls={id + "-panel"} tabIndex={active.source === source ? 0 : -1} onClick={() => select(source)}
          onKeyDown={event => {
            let next: number;
            if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
            else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = tabs.length - 1;
            else return;
            event.preventDefault();
            select(tabs[next].source);
            document.getElementById(id + tabs[next].source)?.focus();
          }}>{sourceNames[source]}</button>)}</div>
      <div role="tabpanel" id={id + "-panel"} aria-labelledby={id + active.source} tabIndex={0} className="raw-panel">
        {active.cards.map((card, index) => <EvidenceCardView key={active.source + index} card={card}/>)}
      </div>
    </details>}
  </section>;
}
