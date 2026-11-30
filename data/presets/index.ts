import { AuditReportSchema, type AuditReport } from "@/types/audit";
import sampleProduct from "./sample-product.json";

const presets = [AuditReportSchema.parse(sampleProduct)];

/** Return a validated local report without contacting external providers. */
export function getPresetById(id: string): AuditReport | undefined {
  return presets.find((preset) => preset.id === id);
}

/** Provide lightweight metadata for demo selectors. */
export function listPresets() {
  return presets.map(({ id, entityName, entityType }) => ({ id, entityName, entityType }));
}
