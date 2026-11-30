import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/audit/route";
import { AuditStreamEventSchema } from "@/types/audit";
import { getPresetById } from "@presets";

function audit(body: unknown) {
  return POST(new Request("http://localhost/api/audit", {
    method: "POST", body: JSON.stringify(body),
  }));
}

describe("skeleton audit", () => {
  it.each([{ presetId: "sample-product" }, { query: "earbuds" }])(
    "streams the contract for %o", async (input) => {
      const response = await audit({ inputType: "text", ...input });
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      const frames = (await response.text()).split("\n\n");
      expect(frames.pop()).toBe("");
      const events = frames.map((frame) => {
        expect(frame).toMatch(/^data: /);
        return AuditStreamEventSchema.parse(JSON.parse(frame.slice(6)));
      });
      expect(events.map((event) => event.type === "stage" ? event.stage : event.type))
        .toEqual(["ingest", "router", "synthesize", "result"]);
      expect(events.at(-1)).toEqual({ type: "result", report: getPresetById("sample-product") });
    },
  );

  it("rejects malformed input and unknown presets", async () => {
    expect((await audit({})).status).toBe(400);
    expect((await audit({ inputType: "text", presetId: "missing" })).status).toBe(404);
  });
});
