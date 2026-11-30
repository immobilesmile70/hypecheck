export const runtime = "nodejs";
export const maxDuration = 60;

/** TODO(Member 2): validate the image and upload it to Vercel Blob. */
export async function POST() {
  return Response.json({ error: "Screenshot upload is unavailable in skeleton mode." }, { status: 501 });
}
