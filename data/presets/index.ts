import { AuditReportSchema, type AuditReport } from "@/types/audit";
import sampleProduct from "./sample-product.json";
import fineOats from "./fine-oats.json";
import budgetEarbuds from "./viral-budget-earbuds.json";
import aestheticCafe from "./viral-aesthetic-cafe.json";

const presets = [sampleProduct, fineOats, budgetEarbuds, aestheticCafe].map(report => AuditReportSchema.parse(report));

/** Return a validated local report without contacting external providers. */
export function getPresetById(id: string): AuditReport | undefined {
  // Older clients still send the original featured-demo ID.
  const canonicalId = id === "viral-skincare-serum" ? fineOats.id : id;
  return presets.find((preset) => preset.id === canonicalId);
}

/** Provide lightweight metadata for demo selectors. */
export function listPresets() {
  return presets.map(({ id, entityName, entityType }) => ({ id, entityName, entityType }));
}
