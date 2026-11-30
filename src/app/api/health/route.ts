export function GET() {
  return Response.json({ ok: true, mode: process.env.ENABLE_LIVE_SCRAPING === "true" ? "live" : "demo" });
}
