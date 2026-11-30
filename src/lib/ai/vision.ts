import { z } from "zod";
import { EntityTypeSchema } from "@/types/audit";

const visionSchema = z.object({
  entityName: z.string().trim().min(2).max(200),
  entityType: EntityTypeSchema,
  brand: z.string().trim().max(100).nullable().optional(),
});

/** Identify the product or place directly from a public HTTP(S) URL or data:image URI via OpenRouter Vision. */
export async function identifyImage(imageUrl: string, signal: AbortSignal) {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey || apiKey === "[SENSITIVE]") return undefined;
  const baseUrl = (process.env.LLM_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const model = process.env.LLM_MODEL || "openrouter/free";
  const isOpenRouter = /openrouter\.ai/i.test(baseUrl);
  try {
    const response = await fetch(baseUrl + "/chat/completions", {
      method: "POST", cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model, temperature: 0, max_tokens: 1200,
        ...(isOpenRouter ? { reasoning: { effort: "low", exclude: true } } : {}),
        messages: [
          {
            role: "system",
            content: "Identify the primary consumer product or physical place/cafe/restaurant shown in the image. Return strictly valid JSON {\"entityName\": string, \"entityType\": \"PRODUCT\" | \"PLACE\", \"brand\": string | null}. Use the exact brand and product/place name visible on packaging, labels, or signage.",
          },
          {
            role: "user",
            content: [
              { type: "text", text: "What exact product or place is this? Return JSON only." },
              { type: "image_url", image_url: { url: imageUrl } },
            ],
          },
        ],
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const raw = (await response.json()).choices?.[0]?.message?.content;
    if (typeof raw !== "string") return undefined;
    const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "");
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return undefined;
    return visionSchema.parse(JSON.parse(cleaned.slice(start, end + 1)));
  } catch {
    return undefined;
  }
}
