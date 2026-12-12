import { createClient } from "@libsql/client/web";
import { drizzle } from "drizzle-orm/libsql";
import { readdirSync, readFileSync, existsSync } from "fs";
import path from "path";
import * as schema from "./src/schema";
import { Actions } from "./src/actions";
import { resolveSession } from "./src/session";
import { pushConfigured, runPushCheck } from "./src/push";
import { fetchWeather } from "./src/weather";
import { completeGoogleCalendarConnect } from "./src/googleCalendar";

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
  "passkeyAuthenticationOptions",
  "passkeyAuthenticate",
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

/** Standard security headers on every response: no framing the app in
    another site, no content-type sniffing, no referrer leaking to
    other sites, HTTPS pinned for a year, and camera/mic/location off
    (the app never uses them). */
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
};

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

Bun.serve({
  port,
  async fetch(req) {
    return withSecurityHeaders(await handleRequest(req));
  },
});

async function handleRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);

    // One public address: the Render subdomain redirects to the real
    // domain. The push-check ping and the Google Calendar callback
    // (registered with Google under the onrender address) are exempt.
    if (
      url.hostname === "helpful-hub.onrender.com" &&
      url.pathname !== "/api/push-check" &&
      url.pathname !== "/google-calendar-callback"
    ) {
      return Response.redirect(
        `https://helpfulhub.co${url.pathname}${url.search}`,
        301,
      );
    }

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

    // Google Calendar connect, second half: Google sends the browser
    // back here with the authorization code + the state the server
    // issued. The state row says which account the code belongs to
    // (the app's session token lives in localStorage, so a plain
    // redirect carries no auth of its own). On success the browser
    // lands back in the app with ?gcal=connected; on any failure it
    // lands with ?gcal=error and the app says so in Settings.
    if (req.method === "GET" && url.pathname === "/google-calendar-callback") {
      const base = new URL("/", req.url).toString();
      const redirect = (gcal: string) => Response.redirect(`${base}?gcal=${gcal}`, 302);
      const code = url.searchParams.get("code") ?? "";
      const state = url.searchParams.get("state") ?? "";
      if (url.searchParams.get("error") || !code || !state) {
        return redirect("error");
      }
      try {
        await completeGoogleCalendarConnect(db, code, state);
        return redirect("connected");
      } catch (err: any) {
        console.error("google calendar connect failed:", err?.message || err);
        return redirect("error");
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

    // Public privacy policy: /privacy serves the static policy page
    // (client/public/privacy.html, copied to dist by the build).
    if (req.method === "GET" && url.pathname === "/privacy") {
      return new Response(Bun.file(path.join(distDir, "privacy.html")));
    }

    // Public about page: /about serves the static about page
    // (client/public/about.html, copied to dist by the build).
    if (req.method === "GET" && url.pathname === "/about") {
      return new Response(Bun.file(path.join(distDir, "about.html")));
    }

    // Public terms of service: /terms serves the static terms page
    // (client/public/terms.html, copied to dist by the build).
    if (req.method === "GET" && url.pathname === "/terms") {
      return new Response(Bun.file(path.join(distDir, "terms.html")));
    }

    let filePath = path.join(distDir, url.pathname === "/" ? "index.html" : url.pathname);
    if (existsSync(filePath) && !filePath.endsWith("/")) {
      return new Response(Bun.file(filePath));
    }
    return new Response(Bun.file(path.join(distDir, "index.html")));
}

console.log(`Helpful Hub running on http://localhost:${port}`);
