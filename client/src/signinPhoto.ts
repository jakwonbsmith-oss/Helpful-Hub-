import { toKey } from "./hub";

/** The sign-in photo: a pool of 15 bundled default home photos, picked
    one per day. No holiday photos — by the owner's choice, the sign-in
    photo never assumes which holidays someone celebrates. Everything
    lives in client/public/signin/ so it works offline and the images
    can't die.
 *
 * Selection rule: the pick is seeded by the day, so it stays the same
    all day and changes day to day. */

const DEFAULT_PHOTOS = [
  "/signin/default-1.jpg",
  "/signin/default-2.jpg",
  "/signin/default-3.jpg",
  "/signin/default-4.jpg",
  "/signin/default-5.jpg",
  "/signin/default-6.jpg",
  "/signin/default-7.jpg",
  "/signin/default-8.jpg",
  "/signin/default-9.jpg",
  "/signin/default-10.jpg",
  "/signin/default-11.jpg",
  "/signin/default-12.jpg",
  "/signin/default-13.jpg",
  "/signin/default-14.jpg",
  "/signin/default-15.jpg",
];

const DEFAULT_ALT = "Cozy home interior";

/** Small deterministic hash (djb2) — the same seed always picks the same
    photo, so the choice is stable within a day. */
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
  const dayKey = toKey(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  const idx = seedIndex(`default:${dayKey}`, DEFAULT_PHOTOS.length);
  return { src: DEFAULT_PHOTOS[idx], alt: DEFAULT_ALT };
}
