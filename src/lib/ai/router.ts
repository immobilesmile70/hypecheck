import type { AuditRequest, RouterPlan } from "@/types/audit";

/** TODO(Member 2): build and validate a router plan from normalized input. */
export async function routeAudit(_input: AuditRequest): Promise<RouterPlan> {
  throw new Error("Live routing is unavailable in skeleton mode.");
}
