/* ------------------------- Stock quotes ------------------------- */
/* One stock price per watched ticker, from Yahoo Finance's chart API
   — free, no API key, no account. Prices are delayed ~15 minutes
   (Yahoo's regular-market data), and the card says so. Quotes are
   cached 60 seconds per symbol so the hub and the push sweep don't
   hammer the API. Nothing is ever invented: an unknown ticker or a
   failed fetch throws an honest error, never a made-up price. */

/** How many tickers one account can watch at once. */
export const MAX_WATCHED_STOCKS = 5;

const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart/";
const QUOTE_CACHE_MS = 60 * 1000;
const QUOTE_FETCH_TIMEOUT_MS = 10_000;
const QUOTE_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

export type StockQuote = {
  symbol: string;
  name: string | null;
  /** Current (delayed) price in dollars, or null when unavailable. */
  price: number | null;
  previousClose: number | null;
  /** Dollars gained/lost vs the previous close, or null. */
  change: number | null;
  /** Percent gained/lost vs the previous close, or null. */
  changePercent: number | null;
  currency: string | null;
};

/** Uppercase a typed ticker and check it looks like one: 1–12 letters,
    digits, dots, or dashes. Returns null when it doesn't. */
export function normalizeSymbol(raw: string): string | null {
  const symbol = raw.trim().toUpperCase().replace(/^\$/, "");
  if (!/^[A-Z0-9.\-]{1,12}$/.test(symbol)) return null;
  return symbol;
}

/** Whole cents for a dollar price, so comparisons never fight
    floating point. */
export function priceToCents(price: number): number {
  return Math.round(price * 100);
}

/** Has the current price crossed the alert's target? "above" fires at
    or over the target, "below" at or under it. Pure — tested directly. */
export function alertCrossed(
  direction: "above" | "below",
  currentCents: number,
  targetCents: number,
): boolean {
  return direction === "above" ? currentCents >= targetCents : currentCents <= targetCents;
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Pull the quote fields out of a Yahoo chart response. Pure — kept
    separate from the fetch so it can be tested without the network.
    Returns null when Yahoo says the symbol has no data. */
export function parseYahooChart(symbol: string, body: any): StockQuote | null {
  const meta = body?.chart?.result?.[0]?.meta;
  if (!meta) return null;
  const price = numOrNull(meta.regularMarketPrice);
  const previousClose = numOrNull(meta.chartPreviousClose);
  if (price == null && previousClose == null) return null;
  const change = price != null && previousClose != null ? price - previousClose : null;
  const changePercent =
    change != null && previousClose != null && previousClose !== 0
      ? (change / previousClose) * 100
      : numOrNull(meta.regularMarketChangePercent);
  return {
    symbol,
    name: typeof meta.longName === "string" && meta.longName ? meta.longName : null,
    price,
    previousClose,
    change,
    changePercent,
    currency: typeof meta.currency === "string" ? meta.currency : null,
  };
}

const quoteCache = new Map<string, { at: number; quote: StockQuote }>();

export async function fetchQuote(symbol: string): Promise<StockQuote> {
  const cached = quoteCache.get(symbol);
  if (cached && Date.now() - cached.at < QUOTE_CACHE_MS) return cached.quote;
  let res: Response;
  try {
    res = await fetch(
      `${YAHOO_BASE}${encodeURIComponent(symbol)}?range=1d&interval=1d`,
      {
        headers: { "User-Agent": QUOTE_USER_AGENT },
        signal: AbortSignal.timeout(QUOTE_FETCH_TIMEOUT_MS),
      },
    );
  } catch {
    throw new Error("The stock price couldn't be loaded right now. Try again in a bit.");
  }
  if (!res.ok) {
    // Yahoo answers 404 when the symbol has no data — an unknown or
    // delisted ticker, not a broken connection. Say so honestly.
    if (res.status === 404) {
      throw new Error(
        `We couldn't find a stock with the ticker ${symbol} — check the spelling and try again.`,
      );
    }
    throw new Error("The stock price couldn't be loaded right now. Try again in a bit.");
  }
  let body: any;
  try {
    body = await res.json();
  } catch {
    throw new Error("The stock price couldn't be loaded right now. Try again in a bit.");
  }
  const quote = parseYahooChart(symbol, body);
  if (!quote || quote.price == null) {
    throw new Error(
      `We couldn't find a stock with the ticker ${symbol} — check the spelling and try again.`,
    );
  }
  if (quoteCache.size > 100) {
    const now = Date.now();
    for (const [k, v] of quoteCache) {
      if (now - v.at >= QUOTE_CACHE_MS) quoteCache.delete(k);
    }
  }
  quoteCache.set(symbol, { at: Date.now(), quote });
  return quote;
}
