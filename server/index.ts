import { createClient } from "@libsql/client/web";
import { drizzle } from "drizzle-orm/libsql";
import { readdirSync, readFileSync, existsSync } from "fs";
import path from "path";
import * as schema from "./src/schema";
import { Actions } from "./src/actions";
import { resolveSession } from "./src/session";
import { pushConfigured, runPushCheck } from "./src/push";

const client = createClient({
  url: process.env.TURSO_DATABASE_URL!.trim().replace(/^libsql:\/\//, "https://"),
  authToken: process.env.TURSO_AUTH_TOKEN?.trim(),
});


await client.execute(`CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY);`);
const appliedRows = await client.execute("SELECT name FROM _migrations");
const applied = new Set(appliedRows.rows.map((r: any) => String(r.name)));

if (existsSync("./drizzle")) {
  const files = readdirSync("./drizzle")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join("./drizzle", file), "utf-8");
    const statements = sql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await client.execute(stmt);
    }
    await client.execute({
      sql: "INSERT INTO _migrations (name) VALUES (?)",
      args: [file],
    });
    console.log(`Applied migration: ${file}`);
  }
}

const db = drizzle(client, { schema });

function weatherCodeToDesc(code: number): string {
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

async function fetchWeather(
  query: string,
  opts?: { location?: { lat: number; lon: number } },
) {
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
  const weatherHost = ["api", "open-meteo", "com"].join(".");
  const wRes = await fetch(
    `https://${weatherHost}/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=1`,
  );
  
  
  const w = (await wRes.json()) as any;
  const cur = w.current;
  const daily = w.daily;
  const desc = weatherCodeToDesc(cur?.weather_code ?? 1);

  return {
    content: {
      location: resolvedName,
      summary: `${desc}, ${Math.round(cur?.temperature_2m ?? 0)}°F`,
      conditions: {
        temperature: cur?.temperature_2m ?? null,
        unit: "°F",
        description: desc,
        feels_like: cur?.apparent_temperature ?? null,
        high: daily?.temperature_2m_max?.[0] ?? null,
        low: daily?.temperature_2m_min?.[0] ?? null,
        humidity_percent: cur?.relative_humidity_2m ?? null,
        precipitation_chance: daily?.precipitation_probability_max?.[0] ?? null,
        wind: cur?.wind_speed_10m != null ? `${Math.round(cur.wind_speed_10m)} mph` : null,
      },
      forecast_days: [
        {
          date: daily?.time?.[0] ?? null,
          summary: `${weatherCodeToDesc(daily?.weather_code?.[0] ?? 1)} with a high of ${Math.round(daily?.temperature_2m_max?.[0] ?? 0)}°F`,
          high: daily?.temperature_2m_max?.[0] ?? null,
          low: daily?.temperature_2m_min?.[0] ?? null,
          precipitation_chance: daily?.precipitation_probability_max?.[0] ?? null,
        },
      ],
      alerts: [],
      sources: [{ title: "Open-Meteo", url: "https://open-meteo.com" }],
    },
  };
}

/* Actions that don't need a signed-in caller: creating an account
   (which starts a new household), signing in, Google sign-in,
   checking an invite code, joining with one, the two password-reset
   steps (asking for a code, and using one to set a new password), and
   the two email-verification steps (asking for a code, and checking
   one so an account can be created). Every other action requires a
   valid session token, and is scoped to that session's household —
   the server never serves one household's data to another. */
const PUBLIC_ACTIONS = new Set([
  "registerAccount",
  "loginAccount",
  "googleAccount",
  "checkInvite",
  "joinWithInvite",
  "requestPasswordReset",
  "resetPassword",
  "requestEmailVerification",
  "verifyEmailCode",
]);

const port = Number(process.env.PORT || 3000);
const distDir = path.resolve(process.cwd(), "dist");

/* Web push sweep: every 5 minutes, find reminders that just fired and
   items that just went past due, and push each once to every subscribed
   device in the household (see server/src/push.ts). The first sweep runs
   30 seconds after boot so a deploy doesn't wait a full interval.
   NOTE: Render's free tier sleeps the server when idle, so the interval
   only runs while the server is awake. GET /api/push-check below lets an
   external cron (e.g. cron-job.org, free) ping the same sweep every few
   minutes to keep pushes flowing — it needs PUSH_CHECK_KEY set. */
const PUSH_CHECK_MS = 5 * 60 * 1000;
let pushCheckRunning = false;
async function scheduledPushCheck(): Promise<void> {
  if (pushCheckRunning) return;
  pushCheckRunning = true;
  try {
    await runPushCheck(db);
  } catch (err) {
    console.error("push check failed:", err);
  } finally {
    pushCheckRunning = false;
  }
}
if (pushConfigured()) {
  setInterval(() => {
    void scheduledPushCheck();
  }, PUSH_CHECK_MS);
  setTimeout(() => {
    void scheduledPushCheck();
  }, 30_000);
}

Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);

    // External-cron trigger for the same push sweep the interval runs.
    // Needs ?key=<PUSH_CHECK_KEY>; without the key set on the server the
    // endpoint answers 503 so it can't be abused to wake/spam the server.
    if (req.method === "GET" && url.pathname === "/api/push-check") {
      const key = process.env.PUSH_CHECK_KEY?.trim();
      const given = url.searchParams.get("key") ?? "";
      if (!key || given !== key) {
        return Response.json({ error: "Push check isn't set up." }, { status: 503 });
      }
      try {
        const result = await runPushCheck(db);
        return Response.json({ result });
      } catch (err: any) {
        return Response.json({ error: err?.message || "Push check failed." }, { status: 500 });
      }
    }

    if (req.method === "POST" && url.pathname === "/api/actions") {
      try {
        const body = (await req.json()) as { action?: string; args?: unknown };
        const actionDef = (Actions as Record<string, any>)[body.action ?? ""];
        if (!actionDef) {
          return Response.json({ error: `Unknown action: ${body.action}` }, { status: 404 });
        }
        // Who is calling? The client sends its session token as
        // `Authorization: Bearer <token>`; resolve it to the account and
        // that account's household. Public actions (sign-up / sign-in /
        // invite check / join) run without one.
        const authHeader = req.headers.get("authorization") ?? "";
        const sessionToken = authHeader.startsWith("Bearer ")
          ? authHeader.slice("Bearer ".length).trim()
          : null;
        const session = sessionToken ? await resolveSession(db, sessionToken) : null;
        if (!PUBLIC_ACTIONS.has(body.action ?? "") && !session) {
          return Response.json(
            { error: "Please sign in again — your session expired or wasn't recognised." },
            { status: 401 },
          );
        }
        const ctx = {
          db: () => db,
          invalidateQueries: () => {},
          tool: { weather: fetchWeather },
          householdId: session ? session.householdId : null,
          accountId: session ? session.account.id : null,
          sessionToken,
        };
        const parsedArgs = actionDef.request.parse(body.args ?? {});
        const result = await actionDef.handler(ctx, parsedArgs);
        return Response.json({ result });
      } catch (err: any) {
        const msg =
          err?.issues?.[0]?.message || err?.message || "Something went wrong.";
        return Response.json({ error: msg }, { status: 400 });
      }
    }

    let filePath = path.join(distDir, url.pathname === "/" ? "index.html" : url.pathname);
    if (existsSync(filePath) && !filePath.endsWith("/")) {
      return new Response(Bun.file(filePath));
    }
    return new Response(Bun.file(path.join(distDir, "index.html")));
  },
});

console.log(`Helpful Hub running on http://localhost:${port}`);
