import type { AuditReport, SourceKey } from "@/types/audit";
import { sampleTranscript } from "@/lib/transcript";
import { safeLink, sourceNames } from "./auditDisplay";

type Fields = Record<string, unknown>;
type Link = { title: string; url: string };
type Highlight = { text: string; time?: string; url?: string };
type Card = { title: string; by?: string; quote?: string; tags: string[]; url?: string;
  highlights?: Highlight[]; summary?: string; references?: Link[] };

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}
function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}
function scalar(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
}
function records(value: unknown) {
  return Array.isArray(value) ? value.map(fields) : [];
}

function videoCard(row: Fields): Card | undefined {
  const videoId = text(row.videoId);
  const base = /^[\w-]{11}$/.test(videoId) ? "https://www.youtube.com/watch?v=" + videoId : undefined;
  const lines = records(row.transcript);
  if (text(row.quote)) lines.unshift({ text: row.quote, startSec: row.timestampSec });
  const segments = lines.flatMap(line => {
    const quote = text(line.text);
    const sec = typeof line.startSec === "number" && Number.isFinite(line.startSec) && line.startSec >= 0 ? line.startSec : undefined;
    return quote && sec !== undefined ? [{ text: quote, startSec: sec }] : [];
  });
  const sampled = sampleTranscript(segments, 3);
  const highlights: Highlight[] = sampled.map(line => {
    const sec = Math.floor(line.startSec);
    return { text: line.text,
      time: String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0"),
      url: base ? base + "&t=" + sec + "s" : safeLink(text(row.url)) };
  });
  for (const comment of records(row.comments).slice(0, 2)) {
    const quote = text(comment.text);
    if (!quote) continue;
    const author = text(comment.author);
    highlights.push({ text: author ? author + ": " + quote : quote, url: safeLink(text(comment.url)) });
  }
  const title = text(row.title);
  if (!title && !highlights.length && !text(row.description)) return;
  const sponsor = row.sponsoredSignal === true || (Array.isArray(row.matchedPhrases) && row.matchedPhrases.some(p => text(p)));
  return { title: title || "Video excerpt", by: text(row.creator) || text(row.author),
    quote: highlights.length ? undefined : text(row.description), tags: sponsor ? ["Sponsor cue"] : [],
    url: safeLink(text(row.url)) || base, highlights };
}

function evidenceCard(source: SourceKey, raw: unknown): Card | undefined {
  const row = fields(raw);
  const url = safeLink(text(row.url));
  if (source === "youtube") return videoCard(row);
  if (source === "google_ai_overview") {
    const summary = text(row.text) || text(raw);
    const references = records(row.sources).flatMap(ref => {
      const href = safeLink(text(ref.url));
      return href ? [{ title: text(ref.title) || href, url: href }] : [];
    });
    if (summary || references.length) return { title: "Google AI summary", summary, references, tags: [] };
    return;
  }
  const quote = text(row.text) || text(row.snippet);
  const title = text(row.title) || text(row.name);
  const by = [text(row.author), text(row.handle)].filter(Boolean).join(" · ") || text(row.brand);
  const tags: string[] = [];
  const rating = scalar(row.rating ?? row.averageRating);
  if (rating) tags.push("★ " + rating + "/5");
  if (row.verified === true) tags.push("Verified purchase");
  if (scalar(row.price)) tags.push("Price " + scalar(row.price));
  if (scalar(row.mrp) && row.mrp !== row.price) tags.push("MRP " + scalar(row.mrp));
  if (text(row.quantity)) tags.push(text(row.quantity));
  if (typeof row.inStock === "boolean") tags.push(row.inStock ? "In stock" : "Out of stock");
  if (source === "amazon" && text(row.availability)) tags.push(text(row.availability));
  if (source === "swiggy_instamart" && text(row.pincode)) tags.push("Pincode " + text(row.pincode));
  for (const [field, label] of [["totalRatings", "ratings"], ["reviewCount", "reviews"], ["likes", "likes"], ["views", "views"], ["retweets", "reposts"]]) {
    if (scalar(row[field])) tags.push(scalar(row[field]) + " " + label);
  }
  if (!quote && !title && !tags.length) return;
  return { title: title || (quote ? (by || sourceNames[source]) : sourceNames[source]),
    by: title || !quote ? by || text(row.address) : undefined, quote, tags, url };
}

export function buildCards(source: SourceKey, rows: unknown[]) {
  return rows.flatMap(raw => {
    const card = evidenceCard(source, raw);
    return card ? [card] : [];
  });
}

export function hasReportedEvidence(report: AuditReport, source: SourceKey) {
  const health = report.sourceStatus[source];
  if (!health || (health.status !== "ok" && health.status !== "cached")) return false;
  if (health.count > 0) return true;
  const keys = { amazon: "amazonListing", swiggy_instamart: "instamart", flipkart: "flipkart", myntra: "myntra",
    google_maps: "maps", google_ai_overview: "aiOverview" } as const;
  if (!(source in keys)) return false;
  const raw = report.rawEvidence[keys[source as keyof typeof keys]];
  return (Array.isArray(raw) ? raw : [raw]).some(record => evidenceCard(source, record) !== undefined);
}

function Summary({ value }: { value: string }) {
  // Plain React text keeps provider markup inert. References have dedicated links below.
  const blocks = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const result = [];
  let items: string[] = [];
  function flush() {
    if (items.length) result.push(<ul key={"list" + result.length}>{items.map((item, i) => <li key={i}>{item}</li>)}</ul>);
    items = [];
  }
  for (const block of blocks) {
    const line = block.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1");
    const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.+)/);
    if (bullet) { items.push(bullet[1]); continue; }
    flush();
    result.push(/^#{1,6}\s/.test(line) ? <h5 key={result.length}>{line.replace(/^#+\s+/, "")}</h5> :
      <p key={result.length}>{line}</p>);
  }
  flush();
  return result;
}

export function EvidenceCardView({ card }: { card: Card }) {
  return <article className="source-card">
    <header><h4>{card.title}</h4>{card.url && <a href={card.url} target="_blank" rel="noreferrer">View source ↗</a>}</header>
    {card.by && <small>{card.by}</small>}
    {card.tags.length > 0 && <div className="source-tags">{card.tags.map(tag => <span className="tag" key={tag}>{tag}</span>)}</div>}
    {card.quote && <blockquote>“{card.quote}”</blockquote>}
    {card.highlights?.map((line, index) => <p className="source-highlight" key={index}>
      {line.time && (line.url ? <a className="timestamp" href={line.url} target="_blank" rel="noreferrer">{line.time}</a> : <span>{line.time}</span>)}
      {line.text}</p>)}
    {card.summary && <Summary value={card.summary}/>}
    {Boolean(card.references?.length) && <div className="source-tags">{card.references?.map((ref, i) =>
      <a className="tag" key={i} href={ref.url} target="_blank" rel="noreferrer">{ref.title} ↗</a>)}</div>}
  </article>;
}
