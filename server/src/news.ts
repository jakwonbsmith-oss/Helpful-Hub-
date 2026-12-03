/* ------------------------- Chicago news ------------------------- */
/* Top Chicago headlines for the Home Hub, from Google News RSS — free,
   no API key, no account. The feed is fetched server-side and cached
   30 minutes; the card shows the top 3 with source and time, expanding to 10, and
   tapping one opens the article. Nothing is ever invented: on a fetch
   or parse failure the result carries an honest error and no items. */

const NEWS_URL =
  "https://news.google.com/rss/search?q=Chicago&hl=en-US&gl=US&ceid=US:en";
const NEWS_CACHE_MS = 30 * 60 * 1000;
const NEWS_FETCH_TIMEOUT_MS = 10_000;
const NEWS_USER_AGENT =
  "Helpful Hub (helpful-hub.onrender.com, contact helpfulhub.support@gmail.com)";
const NEWS_ERROR =
  "Chicago news couldn't be loaded right now. Try Refresh.";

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

let cached: { at: number; result: NewsResult } | null = null;

export async function fetchChicagoNews(): Promise<NewsResult> {
  if (cached && Date.now() - cached.at < NEWS_CACHE_MS) return cached.result;
  const failed = (error: string): NewsResult => {
    const result: NewsResult = { items: [], error, fetchedAtMs: Date.now() };
    cached = { at: Date.now(), result };
    return result;
  };
  let res: Response;
  try {
    res = await fetch(NEWS_URL, {
      headers: { "User-Agent": NEWS_USER_AGENT },
      signal: AbortSignal.timeout(NEWS_FETCH_TIMEOUT_MS),
    });
  } catch {
    return failed(NEWS_ERROR);
  }
  if (!res.ok) return failed(NEWS_ERROR);
  let xml: string;
  try {
    xml = await res.text();
  } catch {
    return failed(NEWS_ERROR);
  }
  const items = parseNewsRss(xml).slice(0, 10);
  if (items.length === 0) return failed(NEWS_ERROR);
  const result: NewsResult = { items, error: null, fetchedAtMs: Date.now() };
  cached = { at: Date.now(), result };
  return result;
}
