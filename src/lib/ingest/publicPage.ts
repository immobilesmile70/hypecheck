import { lookup } from "node:dns/promises";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { BlockList, isIP } from "node:net";
import { within } from "./deadline";

export class BlockedPageError extends Error {}
const special = new BlockList();
for (const [prefix, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) special.addSubnet(prefix, bits, "ipv4");
for (const [prefix, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const)
  special.addSubnet(prefix, bits, "ipv6");
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

function isPublic(address: string) {
  return isIP(address) === 4 ? !special.check(address, "ipv4")
    : isIP(address) === 6 && globalV6.check(address, "ipv6") && !special.check(address, "ipv6");
}

export function checkPageUrl(url: URL, httpsOnly = false) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!(url.protocol === "https:" || (!httpsOnly && url.protocol === "http:")) || url.username || url.password ||
      url.port || (isIP(hostname) ? !isPublic(hostname) : !hostname.includes(".") ||
        /(?:^|\.)(localhost|local|internal|home|lan|test|invalid)$/.test(hostname))) {
    throw new BlockedPageError("Please use a public HTTP(S) page URL.");
  }
  return hostname;
}

// Dial the validated address directly. HTTP Host and TLS identity still use the original host.
async function open(url: URL, signal: AbortSignal, httpsOnly: boolean) {
  const hostname = checkPageUrl(url, httpsOnly);
  const addresses = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublic(address)))
    throw new BlockedPageError("This link does not resolve to a public web page.");
  signal.throwIfAborted();
  const request = url.protocol === "https:" ? httpsGet : httpGet;
  return new Promise<IncomingMessage>((resolve, reject) => {
    request({
      hostname: addresses[0].address, servername: isIP(hostname) ? undefined : hostname,
      path: url.pathname + url.search, agent: false, signal,
      headers: { Host: url.host, Accept: "text/html", "Accept-Encoding": "identity", "User-Agent": "Mozilla/5.0 (compatible; Hypecheck/1.0)" },
    }, resolve).on("error", reject);
  });
}

export const headLimit = 128 * 1024;

async function read(url: URL, signal: AbortSignal, httpsOnly: boolean) {
  for (let hop = 0; hop <= 3; hop++) {
    const response = await open(url, signal, httpsOnly);
    try {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        if (hop === 3) throw new BlockedPageError("This link exceeded three redirects. Try its destination URL.");
        httpsOnly ||= url.protocol === "https:";
        url = new URL(response.headers.location, url);
        continue;
      }
      let html = "";
      if (status >= 200 && status < 300 && /html/i.test(response.headers["content-type"] ?? "text/html")) {
        const decoder = new TextDecoder();
        let remaining = headLimit;
        for await (const chunk of response) {
          const bytes = Buffer.from(chunk).subarray(0, remaining);
          remaining -= bytes.length;
          html += decoder.decode(bytes, { stream: true });
          if (!remaining || /<\/head>/i.test(html)) break;
        }
        html += decoder.decode();
      }
      return { url, html: html.split(/<\/head>/i, 1)[0] };
    } finally { response.destroy(); }
  }
  throw new Error("Unable to resolve this page.");
}

export function readPublicPage(url: URL, signal: AbortSignal, httpsOnly = false) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(4000)]);
  return within(read(url, bounded, httpsOnly), 4000, bounded);
}
