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
 * honest error, never fake data. Place-name lookups first check a
 * small built-in table of well-known US cities below — Nominatim
 * refuses or fails requests from Render's shared IPs, so common places
 * resolve with zero geocoder calls. Unknown names still go through
 * Nominatim; coordinates skip geocoding entirely.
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

/** Well-known US cities, checked before Nominatim so common places
 *  never depend on the geocoder at all. Key is the lowercase city
 *  name; entry is [lat, lon, "City, State"]. Aliases (e.g. "nyc",
 *  "st louis") map to the same entry. */
const KNOWN_CITIES: [string, number, number, string][] = [
  ["chicago", 41.8781, -87.6298, "Chicago, Illinois"],
  ["new york", 40.7128, -74.006, "New York, New York"],
  ["new york city", 40.7128, -74.006, "New York, New York"],
  ["nyc", 40.7128, -74.006, "New York, New York"],
  ["los angeles", 34.0522, -118.2437, "Los Angeles, California"],
  ["houston", 29.7604, -95.3698, "Houston, Texas"],
  ["phoenix", 33.4484, -112.074, "Phoenix, Arizona"],
  ["philadelphia", 39.9526, -75.1652, "Philadelphia, Pennsylvania"],
  ["san antonio", 29.4241, -98.4936, "San Antonio, Texas"],
  ["san diego", 32.7157, -117.1611, "San Diego, California"],
  ["dallas", 32.7767, -96.797, "Dallas, Texas"],
  ["san jose", 37.3382, -121.8863, "San Jose, California"],
  ["austin", 30.2672, -97.7431, "Austin, Texas"],
  ["milwaukee", 43.0389, -87.9065, "Milwaukee, Wisconsin"],
  ["indianapolis", 39.7684, -86.1581, "Indianapolis, Indiana"],
  ["detroit", 42.3314, -83.0458, "Detroit, Michigan"],
  ["minneapolis", 44.9778, -93.265, "Minneapolis, Minnesota"],
  ["st. louis", 38.627, -90.1994, "St. Louis, Missouri"],
  ["st louis", 38.627, -90.1994, "St. Louis, Missouri"],
  ["saint louis", 38.627, -90.1994, "St. Louis, Missouri"],
  ["atlanta", 33.749, -84.388, "Atlanta, Georgia"],
  ["miami", 25.7617, -80.1918, "Miami, Florida"],
  ["seattle", 47.6062, -122.3321, "Seattle, Washington"],
  ["denver", 39.7392, -104.9903, "Denver, Colorado"],
  ["boston", 42.3601, -71.0589, "Boston, Massachusetts"],
  ["san francisco", 37.7749, -122.4194, "San Francisco, California"],
  ["portland", 45.5152, -122.6784, "Portland, Oregon"],
  ["las vegas", 36.1699, -115.1398, "Las Vegas, Nevada"],
  ["nashville", 36.1627, -86.7816, "Nashville, Tennessee"],
  ["charlotte", 35.2271, -80.8431, "Charlotte, North Carolina"],
  ["columbus", 39.9612, -82.9988, "Columbus, Ohio"],
  ["baltimore", 39.2904, -76.6122, "Baltimore, Maryland"],
  ["cleveland", 41.4993, -81.6944, "Cleveland, Ohio"],
  ["kansas city", 39.0997, -94.5786, "Kansas City, Missouri"],
  ["sacramento", 38.5816, -121.4944, "Sacramento, California"],
  ["pittsburgh", 40.4406, -79.9959, "Pittsburgh, Pennsylvania"],
  ["cincinnati", 39.1031, -84.512, "Cincinnati, Ohio"],
  ["orlando", 28.5383, -81.3792, "Orlando, Florida"],
  ["tampa", 27.9506, -82.4572, "Tampa, Florida"],
  ["new orleans", 29.9511, -90.0715, "New Orleans, Louisiana"],
  ["salt lake city", 40.7608, -111.891, "Salt Lake City, Utah"],
  ["oklahoma city", 35.4676, -97.5164, "Oklahoma City, Oklahoma"],
  ["memphis", 35.1495, -90.049, "Memphis, Tennessee"],
  ["st. paul", 44.9537, -93.09, "St. Paul, Minnesota"],
  ["st paul", 44.9537, -93.09, "St. Paul, Minnesota"],
  ["saint paul", 44.9537, -93.09, "St. Paul, Minnesota"],
  ["fort worth", 32.7555, -97.3308, "Fort Worth, Texas"],
  ["raleigh", 35.7796, -78.6382, "Raleigh, North Carolina"],
  ["washington", 38.9072, -77.0369, "Washington, District of Columbia"],
  ["washington dc", 38.9072, -77.0369, "Washington, District of Columbia"],
  ["jacksonville", 30.3322, -81.6557, "Jacksonville, Florida"],
  ["fresno", 36.7378, -119.7871, "Fresno, California"],
  ["long beach", 33.7701, -118.1937, "Long Beach, California"],
  ["omaha", 41.2565, -95.9345, "Omaha, Nebraska"],
  ["albuquerque", 35.0844, -106.6504, "Albuquerque, New Mexico"],
  ["tucson", 32.2217, -110.9265, "Tucson, Arizona"],
  ["el paso", 31.7619, -106.485, "El Paso, Texas"],
  ["honolulu", 21.3069, -157.8583, "Honolulu, Hawaii"],
  ["anchorage", 61.2181, -149.9003, "Anchorage, Alaska"],
  ["boise", 43.615, -116.2023, "Boise, Idaho"],
  ["reno", 39.5296, -119.8138, "Reno, Nevada"],
  ["des moines", 41.5868, -93.625, "Des Moines, Iowa"],
  ["little rock", 34.7465, -92.2896, "Little Rock, Arkansas"],
  ["birmingham", 33.5207, -86.8025, "Birmingham, Alabama"],
  ["providence", 41.824, -71.4128, "Providence, Rhode Island"],
  ["buffalo", 42.8864, -78.8784, "Buffalo, New York"],
  ["hartford", 41.7658, -72.6734, "Hartford, Connecticut"],
  ["newark", 40.7357, -74.1724, "Newark, New Jersey"],
  ["louisville", 38.2527, -85.7585, "Louisville, Kentucky"],
  ["richmond", 37.5407, -77.436, "Richmond, Virginia"],
  ["spokane", 47.6587, -117.426, "Spokane, Washington"],
  ["knoxville", 35.9606, -83.9207, "Knoxville, Tennessee"],
  ["chattanooga", 35.0456, -85.3097, "Chattanooga, Tennessee"],
  ["savannah", 32.0809, -81.0912, "Savannah, Georgia"],
  ["charleston", 32.7765, -79.9311, "Charleston, South Carolina"],
  ["madison", 43.0731, -89.4012, "Madison, Wisconsin"],
  ["grand rapids", 42.9634, -85.6681, "Grand Rapids, Michigan"],
  ["colorado springs", 38.8339, -104.8214, "Colorado Springs, Colorado"],
  ["aurora", 39.7294, -104.8319, "Aurora, Colorado"],
  ["stockton", 37.9577, -121.2908, "Stockton, California"],
  ["riverside", 33.9533, -117.3962, "Riverside, California"],
  ["santa ana", 33.7455, -117.8677, "Santa Ana, California"],
  ["anaheim", 33.8366, -117.9143, "Anaheim, California"],
  ["corpus christi", 27.8006, -97.3964, "Corpus Christi, Texas"],
  ["lubbock", 33.5779, -101.8552, "Lubbock, Texas"],
  ["plano", 33.0198, -96.6989, "Plano, Texas"],
  ["wichita", 37.6872, -97.3301, "Wichita, Kansas"],
  ["tulsa", 36.154, -95.9928, "Tulsa, Oklahoma"],
  ["arlington", 32.7357, -97.1081, "Arlington, Texas"],
  ["bakersfield", 35.3733, -119.0187, "Bakersfield, California"],
  ["oakland", 37.8044, -122.2711, "Oakland, California"],
  ["mesa", 33.4152, -111.8315, "Mesa, Arizona"],
  ["virginia beach", 36.8529, -75.978, "Virginia Beach, Virginia"],
];
const KNOWN_CITY_MAP = new Map(
  KNOWN_CITIES.map(([key, lat, lon, displayName]) => [
    key,
    { lat, lon, displayName },
  ]),
);

/** Look a typed place name up in the built-in table. Matches the city
 *  part before any comma, case-insensitively ("Chicago", "chicago"
 *  and "Chicago, IL" all hit). Returns null for unknown names. */
function lookupKnownCity(name: string): {
  lat: number;
  lon: number;
  displayName: string;
} | null {
  const key = name.split(",")[0].trim().toLowerCase().replace(/\s+/g, " ");
  if (!key) return null;
  return KNOWN_CITY_MAP.get(key) ?? null;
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
    const known = lookupKnownCity(resolvedName);
    if (known) {
      lat = known.lat;
      lon = known.lon;
      resolvedName = known.displayName;
    } else {
      const geo = await geocodePlace(resolvedName);
      if (!geo) {
        return { content: { location: resolvedName, conditions: null, forecast_days: [] } };
      }
      lat = geo.lat;
      lon = geo.lon;
      resolvedName = geo.displayName;
    }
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
