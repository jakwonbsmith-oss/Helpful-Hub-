/* Weather for the Home Hub, via Open-Meteo (no key needed).
 *
 * BUG, Dec 3 2026: the weather card showed a dash for the current
 * temperature and "Partly cloudy with a high of 0°F". Cause: Open-Meteo
 * returns an error payload ({"error":true,"reason":"Daily API request
 * limit exceeded..."}) when its per-IP daily quota is exhausted, and the
 * old code never checked for it — it read `current`/`daily` off the error
 * payload (both undefined) and filled the gaps with fake defaults:
 * `?? 0` made the high 0°F and `?? 1` made the weather code "Partly
 * cloudy". Rules now enforced here:
 *   - an error payload (or a non-OK response) throws a user-facing error
 *     instead of returning fabricated weather;
 *   - a missing value is always null, never a fake 0°F or a guessed
 *     description — summaries are built only from values that exist;
 *   - successful responses are cached 30 minutes per location, so every
 *     hub load doesn't burn the shared-IP daily quota (Render's egress
 *     IPs are shared, which is how the quota gets exhausted).
 */

export function weatherCodeToDesc(code: number): string {
  if (code === 0) return "Clear sky";
  if (code <= 3) return "Partly cloudy";
  if (code <= 48) return "Foggy";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Rain showers";
  if (code <= 86) return "Snow showers";
  return "Thunderstorm";
}

/** A finite number, or null when the value is missing/not a number. */
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** The reason from an Open-Meteo error payload, or null when the body is
 *  not an error payload. */
export function openMeteoErrorReason(w: any): string | null {
  if (!w || typeof w !== "object") return null;
  if (w.error === true && typeof w.reason === "string" && w.reason.trim()) {
    return w.reason.trim();
  }
  return null;
}

export type WeatherContent = {
  location: string;
  summary: string | null;
  conditions: {
    temperature: number | null;
    unit: "°F";
    description: string | null;
    feels_like: number | null;
    high: number | null;
    low: number | null;
    humidity_percent: number | null;
    precipitation_chance: number | null;
    wind: string | null;
  } | null;
  forecast_days: {
    date: string | null;
    summary: string | null;
    high: number | null;
    low: number | null;
    precipitation_chance: number | null;
  }[];
  alerts: never[];
  sources: { title: string; url: string }[];
};

/** Shape a parsed Open-Meteo forecast body into the content getWeather
 *  returns. Never invents a value: anything missing stays null, and the
 *  summary strings are built only from values that actually exist. */
export function buildWeatherContent(w: any, resolvedName: string): WeatherContent {
  const cur = w?.current ?? null;
  const daily = w?.daily ?? null;
  const code = num(cur?.weather_code);
  const desc = code == null ? null : weatherCodeToDesc(code);
  const temp = num(cur?.temperature_2m);
  const dayCode = num(daily?.weather_code?.[0]);
  const dayDesc = dayCode == null ? null : weatherCodeToDesc(dayCode);
  const dayHigh = num(daily?.temperature_2m_max?.[0]);
  const dayLow = num(daily?.temperature_2m_min?.[0]);
  const dayPrecip = num(daily?.precipitation_probability_max?.[0]);
  const daySummary =
    dayDesc != null && dayHigh != null
      ? `${dayDesc} with a high of ${Math.round(dayHigh)}°F`
      : (dayDesc ?? (dayHigh != null ? `High of ${Math.round(dayHigh)}°F` : null));
  return {
    location: resolvedName,
    summary: desc != null && temp != null ? `${desc}, ${Math.round(temp)}°F` : desc,
    conditions: {
      temperature: temp,
      unit: "°F",
      description: desc,
      feels_like: num(cur?.apparent_temperature),
      high: dayHigh,
      low: dayLow,
      humidity_percent: num(cur?.relative_humidity_2m),
      precipitation_chance: dayPrecip,
      wind: num(cur?.wind_speed_10m) != null ? `${Math.round(cur.wind_speed_10m)} mph` : null,
    },
    forecast_days: [
      {
        date: typeof daily?.time?.[0] === "string" ? daily.time[0] : null,
        summary: daySummary,
        high: dayHigh,
        low: dayLow,
        precipitation_chance: dayPrecip,
      },
    ],
    alerts: [],
    sources: [{ title: "Open-Meteo", url: "https://open-meteo.com" }],
  };
}

export const WEATHER_CACHE_MS = 30 * 60 * 1000;
const weatherCache = new Map<string, { at: number; content: WeatherContent }>();

/** Test-only helper: empty the response cache. */
export function clearWeatherCache(): void {
  weatherCache.clear();
}

export async function fetchWeather(
  query: string,
  opts?: { location?: { lat: number; lon: number } },
): Promise<{ content: WeatherContent | { location: string; conditions: null; forecast_days: [] } }> {
  let lat = opts?.location?.lat;
  let lon = opts?.location?.lon;
  let resolvedName = query.replace(/^weather in\s+/i, "").trim();

  if (lat == null || lon == null) {
    const geoHost = ["geocoding-api", "open-meteo", "com"].join(".");
    const geoRes = await fetch(
      `https://${geoHost}/v1/search?name=${encodeURIComponent(resolvedName)}&count=1&language=en&format=json`,
    );
    const geo = (await geoRes.json()) as any;
    const hit = geo?.results?.[0];
    if (!hit) {
      return { content: { location: resolvedName, conditions: null, forecast_days: [] } };
    }
    lat = hit.latitude;
    lon = hit.longitude;
    resolvedName = [hit.name, hit.admin1].filter(Boolean).join(", ");
  }

  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.at < WEATHER_CACHE_MS) {
    return { content: { ...cached.content, location: resolvedName } };
  }

  const weatherHost = ["api", "open-meteo", "com"].join(".");
  const url =
    `https://${weatherHost}/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=1`;
  let wRes: Response;
  try {
    wRes = await fetch(url);
  } catch {
    throw new Error("Weather couldn't be loaded right now. Check the location or try Refresh.");
  }
  let w: any;
  try {
    w = await wRes.json();
  } catch {
    throw new Error("Weather couldn't be loaded right now. Check the location or try Refresh.");
  }
  const reason = openMeteoErrorReason(w);
  if (!wRes.ok || reason != null) {
    if (reason != null && /limit/i.test(reason)) {
      throw new Error(
        "Open-Meteo's daily request limit was reached, so today's weather isn't available right now. Try Refresh later.",
      );
    }
    throw new Error(
      reason ?? "Weather couldn't be loaded right now. Check the location or try Refresh.",
    );
  }
  const content = buildWeatherContent(w, resolvedName);
  if (weatherCache.size > 100) {
    const now = Date.now();
    for (const [k, v] of weatherCache) {
      if (now - v.at >= WEATHER_CACHE_MS) weatherCache.delete(k);
    }
  }
  weatherCache.set(cacheKey, { at: Date.now(), content });
  return { content };
}
