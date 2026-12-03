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
