/* Theme preference for Helpful Hub.
 *
 * Three choices, stored per device in localStorage under "hearth-theme":
 *   "system" — follow the device (prefers-color-scheme), the default for
 *               everyone, including people who never touched the old toggle
 *   "dark"   — always the deep navy theme
 *   "light"  — always the light blue theme
 *
 * People who used the old dark/light toggle have "dark" or "light" stored
 * already; that explicit choice is kept. Anyone with nothing stored (or a
 * value we don't recognise) gets "system".
 *
 * The theme is applied by setting (or removing) data-theme="light" on
 * <html>; the variables live in theme.css ([data-theme="light"] overrides
 * the dark defaults in :root). The widget view (opened by the host with
 * #hatch_view=widget) is left alone — the host paints that surface and
 * sets data-theme itself. */

export type ThemePreference = "system" | "dark" | "light";
export type ResolvedTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "hearth-theme";

export function readThemePreference(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "system" || raw === "dark" || raw === "light") return raw;
  } catch {
    /* storage unavailable — fall through to the default */
  }
  return "system";
}

export function saveThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    /* storage unavailable — the choice just won't stick */
  }
}

export function systemPrefersDark(): boolean {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

export function resolveTheme(pref: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (pref === "dark") return "dark";
  if (pref === "light") return "light";
  return systemDark ? "dark" : "light";
}

export function applyTheme(theme: ResolvedTheme): void {
  const root = document.documentElement;
  if (theme === "light") root.setAttribute("data-theme", "light");
  else root.removeAttribute("data-theme");
}

/** Background color: a per-device palette choice (Settings → Appearance),
    stored in localStorage under "hearth-bg" and applied as data-bg on
    <html>. "navy" is the default theme itself — no attribute, so the
    System/Dark/Light theme keeps full control. Any other palette
    redefines the full variable set in theme.css and wins over the theme
    while picked. */
export type BackgroundId =
  | "navy"
  | "forest"
  | "plum"
  | "slate"
  | "charcoal"
  | "teal"
  | "cream"
  | "sage";

export const BACKGROUND_OPTIONS: { id: BackgroundId; label: string; swatch: string }[] = [
  { id: "navy", label: "Deep navy", swatch: "#0a1830" },
  { id: "forest", label: "Forest green", swatch: "#12291a" },
  { id: "plum", label: "Plum", swatch: "#2a1839" },
  { id: "slate", label: "Slate blue", swatch: "#202a36" },
  { id: "charcoal", label: "Warm charcoal", swatch: "#272320" },
  { id: "teal", label: "Deep teal", swatch: "#0c3039" },
  { id: "cream", label: "Warm cream", swatch: "#f0e6d4" },
  { id: "sage", label: "Sage", swatch: "#dbe5d4" },
];

export const BACKGROUND_STORAGE_KEY = "hearth-bg";

export function readBackground(): BackgroundId {
  try {
    const raw = localStorage.getItem(BACKGROUND_STORAGE_KEY);
    if (BACKGROUND_OPTIONS.some((o) => o.id === raw)) return raw as BackgroundId;
  } catch {
    /* storage unavailable — fall through to the default */
  }
  return "navy";
}

export function saveBackground(bg: BackgroundId): void {
  try {
    localStorage.setItem(BACKGROUND_STORAGE_KEY, bg);
  } catch {
    /* storage unavailable — the choice just won't stick */
  }
}

export function applyBackground(bg: BackgroundId): void {
  const root = document.documentElement;
  if (bg === "navy") root.removeAttribute("data-bg");
  else root.setAttribute("data-bg", bg);
}
