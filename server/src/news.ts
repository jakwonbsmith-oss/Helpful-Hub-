/* ------------------------- Local news ------------------------- */
/* Top headlines for the hub's saved weather location, from Google News
   RSS — free, no API key, no account. The feed is fetched server-side
   and cached 30 minutes per city; the card shows the top 3 with source
   and time, expanding to 10, and tapping one opens the article. Nothing
   is ever invented: on a fetch or parse failure the result carries an
   honest error and no items, and headlines are never passed off as
   another city's — the city they cover travels with the payload. */

function newsUrlForCity(city: string): string {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(city)}&hl=en-US&gl=US&ceid=US:en`;
}
const DEFAULT_CITY = "Chicago";
const NEWS_CACHE_MS = 30 * 60 * 1000;
const NEWS_FETCH_TIMEOUT_MS = 10_000;
const NEWS_USER_AGENT =
  "Helpful Hub (helpful-hub.onrender.com, contact helpfulhub.support@gmail.com)";

export type NewsItem = {
  title: string;
  source: string;
  link: string;
  /** Epoch ms of the article's published time, or null when unknown. */
  publishedAtMs: number | null;
};

export type NewsResult = {
  items: NewsItem[];
  /** Honest error when the feed couldn't be read; null on success. */
  error: string | null;
  fetchedAtMs: number;
  /** The city these headlines cover — the card is titled after it. */
  city: string;
};

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function tagText(block: string, tag: string): string | null {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
  if (!m) return null;
  let text = m[1].trim();
  // CDATA-wrapped content: <![CDATA[ ... ]]>
  const cdata = text.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
  if (cdata) text = cdata[1].trim();
  return text ? decodeEntities(text) : null;
}

/** Parse a Google News RSS document into headline items. Pure — kept
    separate from the fetch so it can be tested without the network. */
export function parseNewsRss(xml: string): NewsItem[] {
  const out: NewsItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null) {
    const block = m[1];
    const rawTitle = tagText(block, "title");
    const link = tagText(block, "link");
    const source = tagText(block, "source");
    if (!rawTitle || !link) continue;
    // Google News titles end with " - <Source>"; the <source> element
    // already carries the source, so strip the suffix to avoid showing
    // it twice. A headline that legitimately contains " - " keeps it
    // unless the tail exactly matches the source.
    let title = rawTitle;
    if (source) {
      const suffix = ` - ${source}`;
      if (title.endsWith(suffix)) title = title.slice(0, -suffix.length).trim();
    }
    const pubDate = tagText(block, "pubDate");
    let publishedAtMs: number | null = null;
    if (pubDate) {
      const t = Date.parse(pubDate);
      publishedAtMs = Number.isFinite(t) ? t : null;
    }
    out.push({ title, source: source ?? "Google News", link, publishedAtMs });
  }
  return out;
}

const COORD_RE = /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/;

/** The city part of a saved weather location ("Milwaukee, Wisconsin" ->
    "Milwaukee"). Returns null when there is no saved location or when it
    is a coordinate string, which needs a reverse-geocode first. Pure —
    kept separate so it can be tested without the network. */
export function cityFromSavedLocation(saved: string | null | undefined): string | null {
  const s = saved?.trim();
  if (!s) return null;
  if (COORD_RE.test(s)) return null;
  const city = s.split(",")[0]?.trim();
  return city ? city : null;
}

// Coordinate string -> resolved city, cached 30 minutes so a hub load
// doesn't reverse-geocode on every refresh.
const cityByCoords = new Map<string, { at: number; city: string }>();

async function cityFromCoords(lat: number, lon: number): Promise<string | null> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const hit = cityByCoords.get(key);
  if (hit && Date.now() - hit.at < NEWS_CACHE_MS) return hit.city;
  let city: string | null = null;
  try {
    const res = await fetch(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
      { signal: AbortSignal.timeout(NEWS_FETCH_TIMEOUT_MS) },
    );
    if (res.ok) {
      const geo = (await res.json()) as { city?: string; locality?: string };
      city = geo.city?.trim() || geo.locality?.trim() || null;
    }
  } catch {
    city = null;
  }
  if (city) cityByCoords.set(key, { at: Date.now(), city });
  return city;
}

/** The city whose headlines the hub should show, from the saved weather
    location: a place name gives its city part, auto-detected coordinates
    are reverse-geocoded, and anything missing or unresolvable falls back
    to Chicago. */
export async function resolveNewsCity(saved: string | null | undefined): Promise<string> {
  const s = saved?.trim();
  if (!s) return DEFAULT_CITY;
  const m = s.match(COORD_RE);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return (await cityFromCoords(lat, lon)) ?? DEFAULT_CITY;
    }
    return DEFAULT_CITY;
  }
  return cityFromSavedLocation(s) ?? DEFAULT_CITY;
}

// One cached feed per city, so switching location fetches fresh
// headlines for the new city instead of serving the old city's.
const cacheByCity = new Map<string, { at: number; result: NewsResult }>();

/** Headlines for the hub's saved weather location (Chicago when none is
    saved or it can't be resolved to a city). */
export async function fetchLocalNews(savedLocation: string | null | undefined): Promise<NewsResult> {
  const city = await resolveNewsCity(savedLocation);
  const key = city.toLowerCase();
  const hit = cacheByCity.get(key);
  if (hit && Date.now() - hit.at < NEWS_CACHE_MS) return hit.result;
  const failed = (error: string): NewsResult => {
    const result: NewsResult = { items: [], error, fetchedAtMs: Date.now(), city };
    cacheByCity.set(key, { at: Date.now(), result });
    return result;
  };
  const error = `${city} news couldn't be loaded right now. Try Refresh.`;
  let res: Response;
  try {
    res = await fetch(newsUrlForCity(city), {
      headers: { "User-Agent": NEWS_USER_AGENT },
      signal: AbortSignal.timeout(NEWS_FETCH_TIMEOUT_MS),
    });
  } catch {
    return failed(error);
  }
  if (!res.ok) return failed(error);
  let xml: string;
  try {
    xml = await res.text();
  } catch {
    return failed(error);
  }
  const items = parseNewsRss(xml).slice(0, 10);
  if (items.length === 0) return failed(error);
  const result: NewsResult = { items, error: null, fetchedAtMs: Date.now(), city };
  cacheByCity.set(key, { at: Date.now(), result });
  return result;
}
