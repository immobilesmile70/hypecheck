import type { NormalizedInstamartData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, rows, text, webUrl } from "./fields";

function words(value: string) {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function amount(value: unknown) {
  const parsed = number(value);
  return typeof value === "number" && parsed !== undefined ? "₹" + parsed : text(value);
}

export async function fetchInstamartData({ query, pincode = "560001" }: {
  query: string; pincode?: string;
}): Promise<NormalizedInstamartData> {
  const terms = new Set(words(query).filter(term => !/^(?:and|for|the|with|pack|buy|online)$/.test(term)));
  if (!terms.size) return { spinId: null };
  const effectivePincode = pincode.trim() || "560001";
  const result = await scrapingdogGet<Record<string, unknown>>("/swiggy/instamart/search", {
    query: query.trim(), pincode: effectivePincode,
  });
  let product;
  let bestScore = 0;
  for (const item of rows(result.products)) {
    if (item.is_sponsored === true || !text(item.spin_id)) continue;
    const names = new Set(words([item.name, item.product, item.brand].map(text).filter(Boolean).join(" ")));
    const score = [...terms].filter(term => names.has(term)).length;
    if (score > bestScore) {
      bestScore = score;
      product = item;
    }
  }
  if (!product) return { spinId: null };
  return {
    spinId: text(product.spin_id) ?? null,
    title: text(product.name) ?? text(product.product),
    brand: text(product.brand), quantity: text(product.quantity),
    price: amount(product.offer_price) ?? amount(product.mrp), mrp: amount(product.mrp),
    imageUrl: webUrl(Array.isArray(product.images) ? product.images[0] : undefined) ?? webUrl(product.image_url),
    averageRating: number(product.rating ?? product.average_rating),
    totalRatings: number(product.rating_count ?? product.total_ratings),
    inStock: typeof product.in_stock === "boolean" ? product.in_stock : undefined,
    url: webUrl(product.product_url) ?? webUrl(product.url),
    pincode: effectivePincode,
  };
}
