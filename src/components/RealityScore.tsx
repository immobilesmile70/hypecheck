import { ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import type { AuditReport } from "@/types/audit";

export function RealityScore({ report }: { report: AuditReport }) {
  const { scores } = report;
  const scored = report.verdictLabel !== "INSUFFICIENT DATA";
  const [mode, setMode] = useState<"hover" | "pinned" | null>(null);
  const open = mode !== null;
  const group = useRef<HTMLDivElement>(null);
  const breakdownId = useId();

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !group.current?.contains(event.target)) setMode(null);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMode(null);
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open]);

  return <div className="reality-score" ref={group}
    onPointerEnter={event => {
      if (event.pointerType === "mouse" && window.matchMedia("(hover: hover)").matches) setMode(value => value ?? "hover");
    }}
    onPointerLeave={() => setMode(value => value === "hover" ? null : value)}
    onBlur={() => setMode(null)}>
    <button type="button" className="score-button" aria-expanded={open} aria-controls={breakdownId}
      onClick={() => setMode(value => value === "pinned" ? null : "pinned")}>
      <span className="score-pie" style={{ "--slice": (scored ? scores.realityScore : 0) + "%" } as CSSProperties}>
        <span className="pie-center"><span>Reality score</span>
          <strong>{scored ? <>{scores.realityScore}<small>%</small></> : "—"}</strong>
          {!scored && <span>Unscored</span>}
        </span>
      </span>
      <span className="score-hint">Score breakdown <ChevronDown size={14} aria-hidden="true"/></span>
    </button>
    <div hidden={!open} id={breakdownId} className="score-breakdown">
      <dl>
        <div><dt>Promotional intensity</dt><dd>{scores.hypeScore}/100</dd></div>
        <div><dt>{report.entityType === "PLACE" ? "Visitor" : "Buyer"} experience</dt><dd>{scores.realityScore}/100</dd></div>
        <div><dt>Hype gap</dt><dd>{scores.hypeGap > 0 ? "+" : ""}{scores.hypeGap} pts</dd></div>
        <div><dt>Confidence</dt><dd>{scores.confidence}%</dd></div>
      </dl>
      <p>{scored ? "The gap is promotional intensity minus experience." : "Evidence is too limited for an overall score."}</p>
    </div>
  </div>;
}
