type Row = Record<string, unknown>;

export function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

export function rows(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(row) : [];
}

export function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function number(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  const match = text(value)?.replaceAll(",", "").match(/^(\d+(?:\.\d+)?)\s*([km])?\b/i);
  if (!match) return undefined;
  const multiplier = { k: 1000, m: 1000000 }[match[2]?.toLowerCase()] ?? 1;
  return Number(match[1]) * multiplier;
}

export function webUrl(value: unknown) {
  const input = text(value);
  if (!input || !URL.canParse(input)) return undefined;
  const url = new URL(input);
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
}
