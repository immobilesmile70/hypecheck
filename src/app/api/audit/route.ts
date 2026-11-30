import { getPresetById } from "@presets";
import { AuditRequestSchema, type AuditStreamEvent } from "@/types/audit";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Stream three simulated stages and a local fixture. TODO(Member 2): wire the live pipeline. */
export async function POST(request: Request) {
  const input = AuditRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ error: "Expected an audit request with a valid inputType." }, { status: 400 });
  }
  const report = getPresetById(input.data.presetId ?? "sample-product");
  if (!report) {
    return Response.json({ error: "Unknown preset." }, { status: 404 });
  }

  const events: AuditStreamEvent[] = [
    { type: "stage", stage: "ingest", status: "done", detail: "Received the demo request." },
    { type: "stage", stage: "router", status: "done", detail: "Selected the sample product." },
    { type: "stage", stage: "synthesize", status: "done", detail: "Loaded the fictional report." },
    { type: "result", report },
  ];
  const encoder = new TextEncoder();
  let next = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (next > 0) await new Promise((resolve) => setTimeout(resolve, 100));
      if (cancelled) return;
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(events[next])}\n\n`));
      next += 1;
      if (next === events.length) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" },
  });
}
