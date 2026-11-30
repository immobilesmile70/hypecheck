import { ArrowRight, ArrowUpRight, Flag, Megaphone } from "lucide-react";
import Image from "next/image";
import type { AuditReport } from "@/types/audit";
import { ContradictionCard } from "./ContradictionCard";
import { EvidenceDrawer } from "./EvidenceDrawer";
import { safeLink, sourceNames } from "./auditDisplay";

const meanings = {
  "OVERHYPED": "The pitch promises more than reviewers experienced.",
  "MIXED REALITY": "Reviewers back some claims and raise doubts about others.",
  "LEGIT HYPE": "The available reviews support the promotional claims.",
  "INSUFFICIENT DATA": "There is too little comparable evidence to judge the claims.",
};

export function AuditReportView({ report, onAlternative }: { report: AuditReport; onAlternative: (name: string) => void }) {
  const { scores, sponsorSignals } = report;
  const thumbnail = safeLink(report.imageUrl);
  return <article className="report" aria-label="Reality audit report">
    <header className="verdict">
      <div><div className="api-list"><span className="tag">{report.entityType}</span><span className="tag">{report.cached ? "Cached report" : "Live report"}</span></div>
        <div className="subject">{thumbnail && <Image src={thumbnail} alt="" width={52} height={52} unoptimized/>}<h2>{report.entityName}</h2></div>
        <strong className="verdict-stamp">{report.verdictLabel}</strong>
        <div className="verdict-context"><span className="tag">Confidence {scores.confidence}%</span>{meanings[report.verdictLabel]}</div>
        <p>{report.verdictSummary}</p></div>
      <div className="scores"><div className={"gap" + (scores.hypeGap > 0 ? " positive" : "")}><span>Hype gap<small>Hype minus reality</small></span>
        <strong>{scores.hypeGap > 0 ? "+" : ""}{scores.hypeGap} <small>pts</small></strong></div>
        <div className="meters">{[["Promotional intensity", scores.hypeScore], [report.entityType === "PLACE" ? "Visitor experience" : "Buyer experience", scores.realityScore]].map(([label, score]) =>
          <div className="meter" key={label}><span>{label}</span><b>{score}<small>/100</small></b>
            <meter aria-label={String(label)} min={0} max={100} value={Number(score)}/></div>)}</div>
      </div>
    </header>
    {sponsorSignals.detected && <aside className="sponsor"><Megaphone size={18}/><div><strong>Sponsor signals detected</strong>
      {sponsorSignals.matchedPhrases.length > 0 && <p>{sponsorSignals.matchedPhrases.map(v => "“" + v + "”").join(", ")}</p>}
      {sponsorSignals.flaggedCreators.length > 0 && <small>{sponsorSignals.flaggedCreators.join(", ")}</small>}</div></aside>}
    <section className="comparisons"><h2>Claims under review</h2>
      {report.contradictions.length ? report.contradictions.map(item => <ContradictionCard key={item.id} item={item}/>)
        : <p>No paired claim and review were available for this audit.</p>}
    </section>
    <div className="followups"><section><h3>Recurring red flags</h3>
      {report.redFlags.length ? <ul>{report.redFlags.map((flag, i) => <li key={i}><Flag size={15}/>
        <div><b>{flag.label}</b><small>{flag.frequency} · {sourceNames[flag.source]}</small></div></li>)}</ul>
        : <p>No recurring complaints were identified.</p>}</section>
      <section><h3>{report.entityType === "PLACE" ? "Visit" : "Buy"} instead</h3>
        {report.alternatives.length ? report.alternatives.map((alt, i) => <div className="alternative" key={i}>
          <button type="button" title={"Audit " + alt.name} onClick={() => onAlternative(alt.name)}>{alt.name}<ArrowRight size={16}/></button>
          <p>{alt.reason}</p>{safeLink(alt.sourceUrl) && <a href={safeLink(alt.sourceUrl)} target="_blank" rel="noreferrer">Source <ArrowUpRight size={13}/></a>}
        </div>) : <p>No alternatives were identified in the evidence.</p>}</section></div>
    <EvidenceDrawer report={report}/>
  </article>;
}
