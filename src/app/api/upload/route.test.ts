import { afterEach, describe, expect, it, vi } from "vitest";
import { put } from "@vercel/blob";
import { POST } from "./route";

vi.mock("@vercel/blob", () => ({ put: vi.fn() }));

const png = [137, 80, 78, 71, 13, 10, 26, 10];
function upload(bytes: number[] | Uint8Array<ArrayBuffer>, type = "image/png") {
  const body = new FormData();
  body.set("file", new Blob([new Uint8Array(bytes)], { type }), "original.png");
  return POST(new Request("http://localhost/api/upload", { method: "POST", body }));
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("screenshot uploads", () => {
  it("explains how to enable Blob when the token is missing", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const result = await upload(png);
    expect(result.status).toBe(503);
    expect((await result.json()).error).toContain("BLOB_READ_WRITE_TOKEN");
    expect(put).not.toHaveBeenCalled();
  });

  it.each([
    ["image/png", png, "png"], ["image/jpeg", [255, 216, 255, 224], "jpg"],
    ["image/webp", Array.from("RIFF0000WEBP", c => c.charCodeAt(0)), "webp"],
  ] as const)("uploads %s to a randomly suffixed public blob", async (mime, bytes, ext) => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "test-only");
    const url = "https://example.public.blob.vercel-storage.com/screenshots/image-suffix." + ext;
    vi.mocked(put).mockResolvedValue({ url } as Awaited<ReturnType<typeof put>>);
    const response = await upload([...bytes], mime);
    expect(await response.json()).toEqual({ imageUrl: url });
    expect(put).toHaveBeenCalledWith("screenshots/image." + ext, expect.any(File), { access: "public", addRandomSuffix: true, contentType: mime });
  });

  it("rejects spoofed image types, unsupported files, empty files and oversized uploads", async () => {
    expect((await upload([60, 115, 118, 103])).status).toBe(415);
    expect((await upload([82, 73, 70, 70], "image/webp")).status).toBe(415);
    expect((await upload(png, "text/html")).status).toBe(415);
    expect((await upload([])).status).toBe(400);
    expect((await upload(new Uint8Array(5 * 1024 * 1024 + 1))).status).toBe(413);
    expect(put).not.toHaveBeenCalled();
  });
});
