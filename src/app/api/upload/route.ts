import { put } from "@vercel/blob";

export const runtime = "nodejs";
export const maxDuration = 60;

const maxBytes = 5 * 1024 * 1024;
const imageTypes = {
  "image/png": { ext: "png", signature: [137, 80, 78, 71, 13, 10, 26, 10] },
  "image/jpeg": { ext: "jpg", signature: [255, 216, 255] },
  "image/webp": { ext: "webp", signature: [82, 73, 70, 70] },
};

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return Response.json({ error: "Send the image as multipart/form-data in the file field." }, { status: 415 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.size) {
    return Response.json({ error: "Choose a PNG, JPEG or WebP image." }, { status: 400 });
  }
  if (file.size > maxBytes) return Response.json({ error: "Choose an image of 5 MB or smaller." }, { status: 413 });
  const format = Object.hasOwn(imageTypes, file.type) ? imageTypes[file.type as keyof typeof imageTypes] : undefined;
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!format || !format.signature.every((byte, index) => header[index] === byte)
    || (format.ext === "webp" && String.fromCharCode(...header.slice(8)) !== "WEBP")) {
    return Response.json({ error: "The image must be a PNG, JPEG or WebP file." }, { status: 415 });
  }
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token || token === "[SENSITIVE]") {
    return Response.json({ error: "Connect a public Vercel Blob store and set BLOB_READ_WRITE_TOKEN in this environment." }, { status: 503 });
  }
  try {
    const blob = await put("screenshots/image." + format.ext, file, {
      access: "public", addRandomSuffix: true, contentType: file.type,
    });
    return Response.json({ imageUrl: blob.url });
  } catch {
    return Response.json({ error: "Screenshot upload failed. Check the Blob store connection and try again." }, { status: 502 });
  }
}
