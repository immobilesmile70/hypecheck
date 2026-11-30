import type { AuditEvidence, AuditReport, RouterPlan } from "@/types/audit";

/** TODO(Member 2): compute metrics and synthesize a report from available evidence. */
export async function synthesize(_plan: RouterPlan, _evidence: AuditEvidence): Promise<AuditReport> {
  throw new Error("Live synthesis is unavailable in skeleton mode.");
}
