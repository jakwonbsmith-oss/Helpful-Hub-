import { holidaysForYear, toKey } from "./hub";

/** The sign-in photo: a pool of bundled photos per holiday (3 each) and a
    pool of 5 default bright home interiors. The photo is picked from the
    pools, never hotlinked — everything lives in client/public/signin/ so
    it works offline and the images can't die.
 *
 * Selection rule: when today is within 14 days before a holiday, through
 * the holiday day itself, that holiday's photo shows instead of a default
 * one. If two holidays fall in the window, the nearest one wins. The pick
 * inside a holiday's pool is seeded by the holiday + its year, so it is
 * stable through that holiday season but can be a different photo next
 * year. The default pick is seeded by the day, so it stays the same all
 * day and changes day to day. Holidays with no pool fall back to the
 * default photos. */

const SEASON_DAYS = 14;

type HolidayPool = { photos: string[]; alt: string };

const HOLIDAY_POOLS: Record<string, HolidayPool> = {
  "Christmas Day": {
    photos: ["/signin/christmas-1.jpg", "/signin/christmas-2.jpg", "/signin/christmas-3.jpg"],
    alt: "Cozy living room decorated for Christmas, with a lit tree and warm lights",
  },
  Halloween: {
    photos: ["/signin/halloween-1.jpg", "/signin/halloween-2.jpg", "/signin/halloween-3.jpg"],
    alt: "Cozy living room decorated for Halloween, with pumpkins and autumn lights",
  },
  "Thanksgiving Day": {
    photos: ["/signin/thanksgiving-1.jpg", "/signin/thanksgiving-2.jpg", "/signin/thanksgiving-3.jpg"],
    alt: "Dining room set for Thanksgiving, with a turkey, pumpkins and candles",
  },
  "New Year's Day": {
    photos: ["/signin/new-years-1.jpg", "/signin/new-years-2.jpg", "/signin/new-years-3.jpg"],
    alt: "Living room decorated for New Year's Eve, with gold balloons and champagne",
  },
  "Valentine's Day": {
    photos: ["/signin/valentines-1.jpg", "/signin/valentines-2.jpg", "/signin/valentines-3.jpg"],
    alt: "Living room decorated for Valentine's Day, with red roses and heart cushions",
  },
  "Easter Sunday": {
    photos: ["/signin/easter-1.jpg", "/signin/easter-2.jpg", "/signin/easter-3.jpg"],
    alt: "Bright living room decorated for Easter, with pastel eggs and spring flowers",
  },
  "Independence Day": {
    photos: ["/signin/independence-1.jpg", "/signin/independence-2.jpg", "/signin/independence-3.jpg"],
    alt: "Front porch decorated for the Fourth of July, with American flags and bunting",
  },
  "St. Patrick's Day": {
    photos: ["/signin/st-patricks-1.jpg", "/signin/st-patricks-2.jpg", "/signin/st-patricks-3.jpg"],
    alt: "Living room decorated for St. Patrick's Day, with green shamrocks and candles",
  },
};

const DEFAULT_PHOTOS = [
  "/signin/default-1.jpg",
  "/signin/default-2.jpg",
  "/signin/default-3.jpg",
  "/signin/default-4.jpg",
  "/signin/default-5.jpg",
];

const DEFAULT_ALT = "Sunlit living room inside a cozy home";

/** Small deterministic hash (djb2) — the same seed always picks the same
    photo, so the choice is stable within its season/day. */
function seedIndex(seed: string, size: number): number {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) + h + seed.charCodeAt(i)) >>> 0;
  }
  return h % size;
}

/** The sign-in photo for a date (defaults to today). Returns the bundled
    image path and its alt text. */
export function signinPhotoForDate(now: Date = new Date()): { src: string; alt: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const year = now.getFullYear();
  // Next year's holidays too: a December date can be within 14 days of
  // next January 1st.
  let best: { days: number; name: string; date: Date } | null = null;
  for (const h of [...holidaysForYear(year), ...holidaysForYear(year + 1)]) {
    if (!HOLIDAY_POOLS[h.name]) continue;
    const [y, m, d] = h.dateKey.split("-").map(Number);
    const holidayNoon = new Date(y, m - 1, d, 12);
    const days = Math.round((holidayNoon.getTime() - today.getTime()) / 86400000);
    if (days < 0 || days > SEASON_DAYS) continue;
    if (!best || days < best.days) best = { days, name: h.name, date: holidayNoon };
  }
  if (best) {
    const pool = HOLIDAY_POOLS[best.name];
    if (pool) {
      const idx = seedIndex(`${best.name}:${best.date.getFullYear()}`, pool.photos.length);
      return { src: pool.photos[idx], alt: pool.alt };
    }
  }
  const dayKey = toKey(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  const idx = seedIndex(`default:${dayKey}`, DEFAULT_PHOTOS.length);
  return { src: DEFAULT_PHOTOS[idx], alt: DEFAULT_ALT };
}
