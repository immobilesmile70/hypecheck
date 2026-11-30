import type { AuditRequest } from "@/types/audit";

/** TODO(Member 2): extract URL hints, resolve screenshots, and handle blocked Reels. */
export async function normalizeInput(request: AuditRequest): Promise<AuditRequest> {
  return { ...request, query: request.query?.trim() };
}
