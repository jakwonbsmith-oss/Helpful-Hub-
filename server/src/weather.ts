/* Weather for the Home Hub, via the National Weather Service
 * (api.weather.gov) — free, no API key, no per-IP daily quota.
 *
 * HISTORY: the app used Open-Meteo until Dec 3 2026. That day the card
 * showed a dash for the current temperature and "Partly cloudy with a
 * high of 0°F": Open-Meteo returns an error payload when its per-IP
 * daily quota is exhausted, and the old code never checked for it —
 * `?? 0` made the high 0°F and `?? 1` made the weather code
 * "Partly cloudy". The fix then was honest errors + no fake values +
 * a 30-minute cache. But Render's egress IPs are shared, so the quota
 * kept getting exhausted and the card kept showing an error instead of
 * weather. weather.gov has no such quota, so the source was switched.
 * Rules carried over from that fix and still enforced here:
 *   - an error response throws a user-facing error instead of
 *     returning fabricated weather;
 *   - a missing value is always null, never a fake 0°F or a guessed
 *     description — summaries are built only from values that exist;
 *   - successful responses are cached 30 minutes per location.
 * weather.gov covers the US only. A location outside the US gets an
 * honest error, never fake data. Place-name lookups use Nominatim
 * (OpenStreetMap) geocoding; coordinates skip it entirely.
 */

const NWS_USER_AGENT =
  "Helpful Hub (helpful-hub.onrender.com, contact helpfulhub.support@gmail.com)";
const NWS_BASE = "https://api.weather.gov";
const GENERIC_ERROR =
  "Weather couldn't be loaded right now. Check the location or try Refresh.";

/** A finite number, or null when the value is missing/not a number. */
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function cToF(c: number): number {
  return (c * 9) / 5 + 32;
}

function kmhToMph(kmh: number): number {
  return kmh * 0.621371;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** An HTTP error from weather.gov, carrying the status for callers that
 *  need to tell a 404 (outside the US) from any other failure. */
class NwsHttpError extends Error {
  status: number;
  constructor(status: number, detail?: string | null) {
    super(detail ?? GENERIC_ERROR);
    this.status = status;
  }
}

/** GET a weather.gov JSON body with the required User-Agent. Throws a
 *  user-facing Error (never returns a partial body) on network failure
 *  or a non-OK response. */
async function nwsGet(url: string): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        "User-Agent": NWS_USER_AGENT,
        Accept: "application/geo+json",
      },
    });
  } catch {
    throw new Error(GENERIC_ERROR);
  }
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error body — fall through to the status check */
  }
  if (!res.ok) {
    const detail = isNonEmptyString(body?.detail)
      ? body.detail.trim()
      : isNonEmptyString(body?.title)
        ? body.title.trim()
        : null;
    throw new NwsHttpError(res.status, detail);
  }
  return body;
}

/** Resolve a typed place name to coordinates via Nominatim. Returns null
 *  when the name can't be resolved (caller returns the empty result). */
async function geocodePlace(name: string): Promise<{
  lat: number;
  lon: number;
  displayName: string;
} | null> {
  let res: Response;
  try {
    res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&q=${encodeURIComponent(name)}`,
      { headers: { "User-Agent": NWS_USER_AGENT } },
    );
  } catch {
    return null;
  }
  if (!res.ok) return null;
  let hits: any;
  try {
    hits = await res.json();
  } catch {
    return null;
  }
  const hit = hits?.[0];
  if (!hit) return null;
  const lat = Number(hit.lat);
  const lon = Number(hit.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const addr = hit.address ?? {};
  const city =
    addr.city ?? addr.town ?? addr.village ?? addr.municipality ?? addr.county ?? null;
  const region = addr.state ?? addr.country ?? null;
  const displayName =
    city && region
      ? `${city}, ${region}`
      : isNonEmptyString(hit.display_name)
        ? hit.display_name.split(",").slice(0, 2).join(",").trim()
        : name;
  return { lat, lon, displayName };
}

/** The forecast + observation-station URLs for a point. Throws an
 *  honest US-only message when the point has no NWS coverage. */
async function getPoint(
  lat: number,
  lon: number,
): Promise<{ forecastUrl: string; stationsUrl: string }> {
  let body: any;
  try {
    body = await nwsGet(`${NWS_BASE}/points/${lat.toFixed(4)},${lon.toFixed(4)}`);
  } catch (e) {
    if (e instanceof NwsHttpError && e.status === 404) {
      throw new Error(
        "That location isn't covered by the National Weather Service — weather is available for US locations only. Try a nearby US city instead.",
      );
    }
    throw e;
  }
  const props = body?.properties ?? {};
  if (!isNonEmptyString(props.forecast) || !isNonEmptyString(props.observationStations)) {
    throw new Error(
      "That location isn't covered by the National Weather Service — weather is available for US locations only. Try a nearby US city instead.",
    );
  }
  return { forecastUrl: props.forecast, stationsUrl: props.observationStations };
}

/** The daily forecast periods for a forecast URL. Throws on failure —
 *  the forecast is essential, unlike the current observation. */
async function getForecastPeriods(forecastUrl: string): Promise<any[]> {
  const body = await nwsGet(forecastUrl);
  const periods = body?.properties?.periods;
  if (!Array.isArray(periods) || periods.length === 0) {
    throw new Error(GENERIC_ERROR);
  }
  return periods;
}

/** The latest observation at the nearest station, or null when it can't
 *  be reached — best effort only; the forecast alone is still usable. */
async function getLatestObservation(stationsUrl: string): Promise<any | null> {
  try {
    const stations = await nwsGet(stationsUrl);
    const stationId = stations?.features?.[0]?.properties?.stationIdentifier;
    if (!isNonEmptyString(stationId)) return null;
    const obs = await nwsGet(`${NWS_BASE}/stations/${stationId}/observations/latest`);
    return obs?.properties ?? null;
  } catch {
    return null;
  }
}

/** A forecast period's temperature in °F (weather.gov serves US units,
 *  but convert if a period ever comes back in °C). */
function periodTempF(period: any): number | null {
  const t = num(period?.temperature);
  if (t == null) return null;
  return period?.temperatureUnit === "C" ? cToF(t) : t;
}

/** An observation value in °C converted to °F. */
function obsTempF(value: unknown): number | null {
  const c = num(value);
  return c == null ? null : cToF(c);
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

/** Shape weather.gov forecast periods + an optional latest observation
 *  into the content getWeather returns. Never invents a value: anything
 *  missing stays null, and the summary strings are built only from
 *  values that actually exist. */
export function buildWeatherContent(
  forecastPeriods: any[],
  obs: any | null,
  resolvedName: string,
): WeatherContent {
  const dayPeriod = forecastPeriods.find((p) => p?.isDaytime === true) ?? null;
  const nightPeriod = forecastPeriods.find((p) => p?.isDaytime === false) ?? null;
  const high = dayPeriod ? periodTempF(dayPeriod) : null;
  const low = nightPeriod ? periodTempF(nightPeriod) : null;
  const dayDesc = isNonEmptyString(dayPeriod?.shortForecast)
    ? dayPeriod.shortForecast.trim()
    : null;
  const dayPrecip = num(dayPeriod?.probabilityOfPrecipitation?.value);
  const dayWindParts = [dayPeriod?.windSpeed, dayPeriod?.windDirection].filter(
    (s) => isNonEmptyString(s),
  );
  const dayWind = dayWindParts.length > 0 ? dayWindParts.join(" ") : null;
  const date =
    typeof (dayPeriod ?? forecastPeriods[0])?.startTime === "string"
      ? (dayPeriod ?? forecastPeriods[0]).startTime.slice(0, 10)
      : null;

  const obsTemp = obs ? obsTempF(obs?.temperature?.value) : null;
  const obsFeels = obs
    ? (obsTempF(obs?.windChill?.value) ?? obsTempF(obs?.heatIndex?.value))
    : null;
  const obsDesc = isNonEmptyString(obs?.textDescription)
    ? obs.textDescription.trim()
    : null;
  const desc = obsDesc ?? dayDesc;
  const humidity = obs ? num(obs?.relativeHumidity?.value) : null;
  const obsWindKmh = obs ? num(obs?.windSpeed?.value) : null;
  const wind =
    obsWindKmh != null ? `${Math.round(kmhToMph(obsWindKmh))} mph` : dayWind;

  const daySummary =
    dayDesc != null && high != null
      ? `${dayDesc} with a high of ${Math.round(high)}°F`
      : (dayDesc ?? (high != null ? `High of ${Math.round(high)}°F` : null));
  return {
    location: resolvedName,
    summary: desc != null && obsTemp != null ? `${desc}, ${Math.round(obsTemp)}°F` : desc,
    conditions: {
      temperature: obsTemp,
      unit: "°F",
      description: desc,
      feels_like: obsFeels,
      high,
      low,
      humidity_percent: humidity,
      precipitation_chance: dayPrecip,
      wind,
    },
    forecast_days: [
      {
        date,
        summary: daySummary,
        high,
        low,
        precipitation_chance: dayPrecip,
      },
    ],
    alerts: [],
    sources: [{ title: "National Weather Service", url: "https://www.weather.gov" }],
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
    const geo = await geocodePlace(resolvedName);
    if (!geo) {
      return { content: { location: resolvedName, conditions: null, forecast_days: [] } };
    }
    lat = geo.lat;
    lon = geo.lon;
    resolvedName = geo.displayName;
  }

  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && Date.now() - cached.at < WEATHER_CACHE_MS) {
    return { content: { ...cached.content, location: resolvedName } };
  }

  const point = await getPoint(lat, lon);
  const periods = await getForecastPeriods(point.forecastUrl);
  const obs = await getLatestObservation(point.stationsUrl);
  const content = buildWeatherContent(periods, obs, resolvedName);
  if (weatherCache.size > 100) {
    const now = Date.now();
    for (const [k, v] of weatherCache) {
      if (now - v.at >= WEATHER_CACHE_MS) weatherCache.delete(k);
    }
  }
  weatherCache.set(cacheKey, { at: Date.now(), content });
  return { content };
}
