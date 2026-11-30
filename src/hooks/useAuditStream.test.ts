import { describe, expect, it } from "vitest";
import { readAuditEvents } from "./useAuditStream";
import { describeInput } from "@/components/auditDisplay";

describe("browser audit input", () => {
  it.each([
    ["aesthetic café", "Product / Place Text", "text"],
    ["amazon.in/dp/B123456789", "Amazon Link", "url"],
    ["maps.app.goo.gl/example", "Google Maps Link", "url"],
    ["https://www.google.co.in/maps/place/Local+Cafe", "Google Maps Link", "url"],
    ["https://m.youtube.com/shorts/A1234567890", "YouTube Short", "url"],
    ["https://youtu.be/A1234567890", "YouTube Video", "url"],
    ["https://www.instagram.com/reel/abc/", "Instagram Reel", "url"],
    ["https://www.instagram.com.example.com/reel/abc/", "Web Link", "url"],
  ])("recognizes %s", (value, label, inputType) => {
    expect(describeInput(value)).toMatchObject({ label, inputType });
  });
});

describe("audit stream reader", () => {
  it("preserves split Unicode and parses events across CRLF and bare LF frames", async () => {
    const stage = { type: "stage", status: "running", stage: "router", detail: "Finding cafés" };
    const fallback = { type: "fallback_required", reason: "Caption unavailable", suggestedAction: "upload_screenshot" };
    const data = new TextEncoder().encode(": heartbeat\r\n\r\ndata: " + JSON.stringify(stage) +
      "\r\n\r\ndata:" + JSON.stringify(fallback) + "\n\n");
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      for (const byte of data) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    } });
    const events = [];
    for await (const event of readAuditEvents(body)) events.push(event);
    expect(events).toEqual([stage, fallback]);
  });

  it("cancels an open stream after a terminal event", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"error","message":"Source unavailable"}\n\n'));
      },
      cancel() { cancelled = true; },
    });
    for await (const event of readAuditEvents(body)) {
      expect(event.type).toBe("error");
      break;
    }
    expect(cancelled).toBe(true);
  });
});
