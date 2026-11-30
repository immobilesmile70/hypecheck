import { normalizeInput } from "@/lib/ingest/normalizeInput";
import { routeAudit } from "@/lib/ai/router";
import { synthesize } from "@/lib/ai/synthesize";
import { AuditRequestSchema, type AuditReport, type AuditStreamEvent } from "@/types/audit";
import { collect } from "./collect";

export const runtime = "nodejs";
export const maxDuration = 60;

function httpUrl(value?: string) {
  return !!value && URL.canParse(value) && /^https?:\/\//i.test(value);
}

function validImageUrl(value?: string) {
  return httpUrl(value) || (!!value && /^data:image\/(?:png|jpeg|webp);base64,/i.test(value));
}

export async function POST(request: Request) {
  const parsed = AuditRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Expected an audit request with a valid inputType." }, { status: 400 });
  const input = parsed.data;
  const query = input.query?.trim();
  if (!input.presetId && (input.imageUrl ? !validImageUrl(input.imageUrl) : (
    !query || query.length > 4000 || input.inputType === "screenshot" || (input.inputType === "url" && !httpUrl(query))
  ))) return Response.json({ error: "Provide a name, an HTTP(S) link, or a screenshot imageUrl." }, { status: 400 });

  // Preserve the original credential-free text demo and label the sample explicitly in the stream.
  const live = process.env.ENABLE_LIVE_SCRAPING === "true";
  const demo = !live && !input.forceLive && !input.imageUrl && input.inputType === "text" && !httpUrl(query);
  let preset: AuditReport | undefined;
  if (input.presetId || demo) {
    const lookup = await normalizeInput({ ...input, presetId: input.presetId || "sample-product" });
    if (lookup.kind !== "preset") return Response.json({ error: "Unknown preset." }, { status: 404 });
    preset = lookup.report;
  } else if (!live) {
    return Response.json({ error: "Enable ENABLE_LIVE_SCRAPING or select a saved preset." }, { status: 503 });
  }

  const cancel = new AbortController();
  const signal = AbortSignal.any([request.signal, cancel.signal]);
  // Leave room after collection for the 8s synthesis timeout and flushing the final frame.
  const sourceDeadline = Date.now() + 48_000;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      function emit(event: AuditStreamEvent) {
        if (!signal.aborted) controller.enqueue(encoder.encode("data: " + JSON.stringify(event) + "\n\n"));
      }
      try {
        if (preset) {
          emit({ type: "stage", stage: "ingest", status: "done", detail: demo && !input.presetId
            ? "Live scraping is disabled. Showing the fictional sample audit." : "Loaded a saved audit." });
          emit({ type: "stage", stage: "router", status: "skipped", detail: "Serving preset " + preset.entityName + "." });
          emit({ type: "stage", stage: "synthesize", status: "done", detail: "Returning the saved report." });
          emit({ type: "result", report: preset });
          return;
        }
        emit({ type: "stage", stage: "ingest", status: "running", detail: "Identifying the audit subject." });
        const hasPublicImage = httpUrl(input.imageUrl);
        if (hasPublicImage) emit({ type: "stage", stage: "google_lens", source: "google_lens", status: "running",
          detail: "Looking for visual matches." });
        const normalized = await normalizeInput(input, signal);
        signal.throwIfAborted();
        if (normalized.kind === "fallback") {
          if (hasPublicImage) emit({ type: "stage", stage: "google_lens", source: "google_lens", status: "error",
            detail: normalized.reason });
          emit({ type: "stage", stage: "ingest", status: "skipped", detail: "More input is needed." });
          emit({ type: "fallback_required", reason: normalized.reason, suggestedAction: normalized.suggestedAction });
          return;
        }
        if (normalized.kind !== "ready") throw new Error("Input unavailable.");
        const { hints } = normalized;
        emit({ type: "stage", stage: "ingest", status: "done", detail: "Identified the input." });
        if (hints.lensFailure && hasPublicImage) emit({ type: "stage", stage: "google_lens", source: "google_lens", status: "error",
          detail: hints.lensFailure });
        else if (hints.evidence.lens) emit({ type: "stage", stage: "google_lens", source: "google_lens", status: "done",
          detail: "Found " + hints.evidence.lens.matches.length + " visual matches." });
        else if (input.imageUrl && !hasPublicImage) emit({ type: "stage", stage: "google_lens", source: "google_lens", status: "skipped",
          detail: "Identified directly from uploaded image." });
        emit({ type: "stage", stage: "router", status: "running", detail: "Choosing sources." });
        const plan = await routeAudit(hints, signal);
        signal.throwIfAborted();
        emit({ type: "router", plan });
        emit({ type: "stage", stage: "router", status: "done", detail: "Selected sources for " + plan.entityName + "." });
        const { evidence, failures } = await collect(plan, hints.evidence, sourceDeadline, signal, emit, hints.amazonDomain);
        if (hints.lensFailure && hasPublicImage) failures.google_lens = hints.lensFailure;
        signal.throwIfAborted();
        emit({ type: "stage", stage: "synthesize", status: "running", detail: "Comparing claims and customer evidence." });
        const report = await synthesize(plan, evidence, failures, signal);
        if (!report.imageUrl && httpUrl(hints.imageUrl)) report.imageUrl = hints.imageUrl;
        emit({ type: "stage", stage: "synthesize", status: "done", detail: "Finished the evidence comparison." });
        emit({ type: "result", report });
      } catch {
        emit({ type: "error", message: "The audit could not finish. Try again or select a saved preset." });
      } finally {
        if (!cancel.signal.aborted) controller.close();
      }
    },
    cancel() { cancel.abort(); },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive",
  } });
}
