// Calendar links the server is willing to fetch (iCal import), and a fetch
// that can't be pointed at the server's own network (SSRF).
import { lookup } from "dns/promises";
import { isIP } from "net";

/** Calendar hosts we import from. Subdomains are allowed (www., ical., admin.). */
const ALLOWED_HOSTS: RegExp[] = [
  /(^|\.)airbnb\.[a-z]{2,3}(\.[a-z]{2})?$/, // airbnb.com, airbnb.com.ph, airbnb.co.uk …
  /(^|\.)booking\.com$/,
  /(^|\.)vrbo\.com$/,
  /(^|\.)homeaway\.[a-z]{2,3}(\.[a-z]{2})?$/,
  /(^|\.)expedia\.com$/,
  /(^|\.)agoda\.com$/,
  /(^|\.)tripadvisor\.[a-z]{2,3}(\.[a-z]{2})?$/,
  /^calendar\.google\.com$/,
  /^outlook\.(live|office365)\.com$/,
];

const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/** null when we'd fetch this link, otherwise what's wrong with it. */
export function icalUrlProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "That isn't a valid link.";
  }
  if (url.protocol !== "https:") return "The calendar link should start with https://";
  if (url.username || url.password) return "The calendar link can't contain a username or password.";
  if (url.port && url.port !== "443") return "The calendar link can't use a custom port.";
  const host = url.hostname.toLowerCase();
  if (isIP(host)) return "Use the calendar's web address, not an IP address.";
  if (!ALLOWED_HOSTS.some((re) => re.test(host))) {
    return "Use the iCal export link from Airbnb, Booking.com, Vrbo, Agoda, Expedia, Tripadvisor, Google or Outlook.";
  }
  return null;
}

/** Loopback, private, link-local, CGNAT, multicast and other non-public ranges. */
function isPrivateAddress(ip: string): boolean {
  if (ip.includes(":")) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
  }
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

async function assertPublicHost(host: string) {
  const addrs = await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new Error("That calendar link points somewhere we can't fetch from.");
  }
}

/**
 * Fetches a calendar feed: allowed hosts only, public addresses only, every
 * redirect re-checked, with a time limit and a size cap.
 */
export async function fetchIcal(raw: string): Promise<string> {
  let current = raw;
  for (let hop = 0; hop < 4; hop++) {
    const problem = icalUrlProblem(current);
    if (problem) throw new Error(problem);
    const url = new URL(current);
    await assertPublicHost(url.hostname);

    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": "Mozilla/5.0 (Integrio calendar sync)" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) throw new Error("The calendar link redirected nowhere.");
      current = new URL(next, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`The calendar site answered ${res.status}.`);

    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) throw new Error("That calendar is too large to import.");
    const reader = res.body?.getReader();
    if (!reader) return "";
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new Error("That calendar is too large to import.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("The calendar link redirected too many times.");
}
