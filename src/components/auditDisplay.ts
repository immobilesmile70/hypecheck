import type { SourceKey } from "@/types/audit";

export const sourceNames: Record<SourceKey, string> = {
  swiggy_instamart: "Swiggy Instamart",
  google_lens: "Google Lens", flipkart: "Flipkart", myntra: "Myntra", google_maps: "Google Maps",
  youtube: "YouTube", x: "X (Twitter)", google_reddit: "Reddit", google_ai_overview: "Google AI summary", amazon: "Amazon",
};

export const demos = [
  { id: "fine-oats", title: "Oats", kind: "Product" },
  { id: "viral-budget-earbuds", title: "Budget earbuds", kind: "Product" },
  { id: "viral-aesthetic-cafe", title: "Aesthetic café", kind: "Place" },
] as const;

export interface FeaturedPreview {
  title: string;
  hype: number;
  reality: number;
  gap: number;
  claim: string;
  author?: string;
  reviews: { text: string; rating?: number; source: string }[];
}

export function describeInput(value: string) {
  const text = value.trim();
  const normalized = /^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(text) ? "https://" + text : text;
  let url: URL;
  try {
    url = new URL(normalized);
    if (!["https:", "http:"].includes(url.protocol)) throw new Error();
  } catch {
    return { label: "Product / Place Text", inputType: "text" as const, query: text };
  }
  const host = url.hostname.replace(/^(?:www\.|m\.)/, "");
  let label = "Web Link";
  if (/^amazon\.(?:com|in|co\.uk|ca|de|fr|it|es|co\.jp|com\.au)$/.test(host) || host === "amzn.to" || host === "amzn.in") label = "Amazon Link";
  else if (["flipkart.com", "dl.flipkart.com", "fkrt.it"].includes(host)) label = "Flipkart Link";
  else if (host === "myntra.com") label = "Myntra Link";
  else if ((host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") && /\/status\/\d+(?:\/|$)/.test(url.pathname)) label = "X / Twitter Post";
  else if (host === "maps.app.goo.gl" || host === "goo.gl" && url.pathname.startsWith("/maps") ||
    /^(?:maps\.)?google\.(?:com|in|co\.in|co\.uk|ca|de|fr|com\.au)$/.test(host) &&
    (host.startsWith("maps.") || url.pathname.startsWith("/maps"))) label = "Google Maps Link";
  else if (host === "youtube.com" || host === "youtu.be") label = url.pathname.startsWith("/shorts/") ? "YouTube Short" : "YouTube Video";
  else if (host === "instagram.com" && /^\/reels?\//.test(url.pathname)) label = "Instagram Reel";
  else if (host === "instagram.com" && /^\/(?:p|tv)\//.test(url.pathname)) label = "Instagram Post";
  return { label, inputType: "url" as const, query: url.href };
}

export function safeLink(value?: string) {
  return value && /^https?:\/\//i.test(value) ? value : undefined;
}
