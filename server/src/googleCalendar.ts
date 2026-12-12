import { and, eq, inArray, isNotNull, lt } from "drizzle-orm";
import * as schema from "./schema";
import { randomHex } from "./session";

/* ------------------------- Google Calendar sync ------------------------- */
/* One-way-ish sync between a person's own Google Calendar (their phone
 * calendar) and the hub calendar:
 *
 *   Google -> hub: the connected account's primary-calendar events are
 *   imported into google_calendar_events and shown read-only alongside
 *   hub events in the Calendar tab and Home Hub. Imported events are
 *   shared with the whole household — every member sees them, labeled
 *   with the name of the account that connected the calendar. The
 *   connection itself (tokens, last sync) stays per-account.
 *   Hub -> Google: creating, editing, or deleting a hub event mirrors
 *   that change to the connected account's primary calendar (the hub
 *   event row keeps the Google event id). A mirror failure never loses
 *   the hub event — it is recorded on the connection and surfaced in
 *   Settings.
 *
 * Auth is the server-side authorization-code flow, separate from the
 * Google Identity Services sign-in the app already uses (that only
 * proves identity — an ID token carries no calendar access). Setup the
 * app owner must do in Google Cloud / Render (see the report):
 *   - the same Google Cloud OAuth client the sign-in uses, with the
 *     Google Calendar API enabled and the redirect URI below registered;
 *   - GOOGLE_CALENDAR_CLIENT_SECRET in Render (the client's secret);
 *   - GOOGLE_CALENDAR_CLIENT_ID only if a different client is used.
 * Tokens live in the Turso DB, server-side only — they are never sent
 * to the browser and never logged. Access tokens last an hour and are
 * refreshed with the stored refresh token; a revoked grant clears the
 * tokens and the account must reconnect.
 *
 * Limits, by design: imported Google events are read-only in the hub,
 * and there is no conflict resolution — an edit made on Google to a
 * hub-created event does not flow back into the hub, and the next hub
 * edit of that event overwrites the Google copy. */

export const HOUSEHOLD_TIME_ZONE = "America/Chicago";
export const GOOGLE_CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email";
const GOOGLE_CLIENT_ID_FALLBACK = "475985197461-fej4mi0hs0co72l9h7olr92k7281d7eu.apps.googleusercontent.com";
const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_API_BASE = "https://www.googleapis.com/calendar/v3";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo";
const IMPORT_PAST_DAYS = 7;
const IMPORT_FUTURE_DAYS = 90;
const SYNC_THROTTLE_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;

export type GoogleConnectionRow = typeof schema.googleCalendarConnections.$inferSelect;

export function googleCalendarClientId(): string {
  return process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() || GOOGLE_CLIENT_ID_FALLBACK;
}

export function googleCalendarConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim());
}

export function googleCalendarRedirectUri(): string {
  return (
    process.env.GOOGLE_CALENDAR_REDIRECT_URI?.trim() ||
    "https://helpful-hub.onrender.com/google-calendar-callback"
  );
}

function setupError(): Error {
  return new Error(
    "Google Calendar isn't set up yet — the app owner needs to add the Google Calendar keys in Render first.",
  );
}

/** The authorization URL the browser is sent to for the connect step.
    `state` is a short-lived CSRF token tied to the account (see
    google_calendar_oauth_states). access_type=offline + prompt=consent
    so Google returns a refresh token even if the account connected
    before. */
export function buildGoogleCalendarAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: googleCalendarClientId(),
    redirect_uri: googleCalendarRedirectUri(),
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

async function postForm(url: string, params: Record<string, string>): Promise<any> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = body?.error_description || body?.error || `Google returned ${res.status}.`;
    const e = new Error(typeof err === "string" ? err : `Google returned ${res.status}.`);
    (e as any).googleError = body?.error ?? null;
    throw e;
  }
  return body;
}

async function googleFetch(
  path: string,
  accessToken: string,
  init?: { method?: string; body?: unknown },
): Promise<any> {
  const res = await fetch(`${GOOGLE_API_BASE}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 204) return null;
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      body?.error?.message || body?.error_description || `Google Calendar returned ${res.status}.`;
    const e = new Error(typeof message === "string" ? message : `Google Calendar returned ${res.status}.`);
    (e as any).status = res.status;
    throw e;
  }
  return body;
}

/** The stored connection for an account, or null when it never
    connected (or was disconnected / revoked). */
export async function getGoogleConnection(db: any, accountId: number): Promise<GoogleConnectionRow | null> {
  const rows = await db
    .select()
    .from(schema.googleCalendarConnections)
    .where(eq(schema.googleCalendarConnections.accountId, accountId));
  const row = rows[0] as GoogleConnectionRow | undefined;
  if (!row || !row.refreshToken) return null;
  return row;
}

export async function setConnectionError(db: any, accountId: number, message: string | null): Promise<void> {
  await db
    .update(schema.googleCalendarConnections)
    .set({ lastError: message, updatedAt: new Date() })
    .where(eq(schema.googleCalendarConnections.accountId, accountId));
}

/** Clears a dead connection's tokens (revoked grant) so the account
    shows as disconnected and can reconnect; the error stays visible. */
async function clearConnectionTokens(db: any, accountId: number, message: string): Promise<void> {
  await db
    .update(schema.googleCalendarConnections)
    .set({ accessToken: "", refreshToken: "", lastError: message, updatedAt: new Date() })
    .where(eq(schema.googleCalendarConnections.accountId, accountId));
}

function isRevokedError(err: any): boolean {
  return err?.googleError === "invalid_grant" || /invalid_grant/i.test(err?.message ?? "");
}

/** A usable access token for the account, refreshing it first when it
    is expired or about to expire. Throws a plain user-facing error when
    there is no connection, and clears the tokens when Google says the
    grant was revoked. */
export async function getValidAccessToken(
  db: any,
  accountId: number,
): Promise<{ connection: GoogleConnectionRow; accessToken: string }> {
  if (!googleCalendarConfigured()) throw setupError();
  const connection = await getGoogleConnection(db, accountId);
  if (!connection) {
    throw new Error("Google Calendar isn't connected for this account — connect it in Settings first.");
  }
  const expiresAt = connection.tokenExpiresAt instanceof Date
    ? connection.tokenExpiresAt.getTime()
    : new Date(connection.tokenExpiresAt).getTime();
  if (expiresAt - Date.now() > 60_000) {
    return { connection, accessToken: connection.accessToken };
  }
  try {
    const body = await postForm(GOOGLE_TOKEN_URL, {
      client_id: googleCalendarClientId(),
      client_secret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET!.trim(),
      refresh_token: connection.refreshToken,
      grant_type: "refresh_token",
    });
    if (!body.access_token) throw new Error("Google didn't return a fresh access token.");
    const newExpiresAt = new Date(Date.now() + Number(body.expires_in ?? 3600) * 1000);
    await db
      .update(schema.googleCalendarConnections)
      .set({
        accessToken: String(body.access_token),
        ...(body.refresh_token ? { refreshToken: String(body.refresh_token) } : {}),
        tokenExpiresAt: newExpiresAt,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(schema.googleCalendarConnections.accountId, accountId));
    return { connection: { ...connection, accessToken: String(body.access_token) }, accessToken: String(body.access_token) };
  } catch (err: any) {
    if (isRevokedError(err)) {
      await clearConnectionTokens(
        db,
        accountId,
        "Google access was revoked — reconnect Google Calendar in Settings.",
      );
      throw new Error("Google access was revoked — reconnect Google Calendar in Settings.");
    }
    throw new Error(
      err?.message ? `Couldn't refresh the Google connection: ${err.message}` : "Couldn't refresh the Google connection.",
    );
  }
}

async function getGoogleUserEmail(accessToken: string): Promise<string> {
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || !body.email) throw new Error("Google didn't return an email for this account.");
  return String(body.email).toLowerCase();
}

/* ------------------------- Wall-clock helpers ------------------------- */
/* Hub dates are household wall-clock (America/Chicago); Google wants
   RFC3339. These mirror the push module's approach (Intl parts in the
   household zone) — no date library involved. */

export function chicagoParts(date: Date): { dateKey: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: HOUSEHOLD_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return {
    dateKey: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

function addDaysKey(key: string, n: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Minutes between UTC and Chicago wall-clock at this instant
    (negative: Chicago is behind UTC). */
function chicagoOffsetMinutes(utcDate: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: HOUSEHOLD_TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(utcDate);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return (asUTC - utcDate.getTime()) / 60000;
}

/** A Chicago wall-clock moment (date + HH:MM) as UTC milliseconds. */
export function chicagoWallToUtcMs(dateKey: string, time: string): number {
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  const [hh = 0, mm = 0] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = chicagoOffsetMinutes(new Date(guess));
  let utc = guess - off * 60000;
  const off2 = chicagoOffsetMinutes(new Date(utc));
  if (off2 !== off) utc = guess - off2 * 60000;
  return utc;
}

/** An RFC3339 instant as Chicago wall-clock date + HH:MM. */
export function isoToChicago(iso: string): { dateKey: string; time: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error("Google returned a date the hub can't read.");
  const parts = chicagoParts(date);
  const hh = String(Math.floor(parts.minutes / 60)).padStart(2, "0");
  const mm = String(parts.minutes % 60).padStart(2, "0");
  return { dateKey: parts.dateKey, time: `${hh}:${mm}` };
}

/* ------------------------- Connect flow ------------------------- */

/** Starts a connect: stores a 10-minute CSRF state for this account
    and returns the Google authorization URL to send the browser to. */
export async function startGoogleCalendarConnect(db: any, accountId: number): Promise<{ url: string }> {
  if (!googleCalendarConfigured()) throw setupError();
  const state = randomHex(32);
  const now = Date.now();
  await db.delete(schema.googleCalendarOauthStates).where(lt(schema.googleCalendarOauthStates.expiresAt, new Date(now)));
  await db.insert(schema.googleCalendarOauthStates).values({
    state,
    accountId,
    expiresAt: new Date(now + 10 * 60 * 1000),
  });
  return { url: buildGoogleCalendarAuthUrl(state) };
}

/** Finishes a connect: the /google-calendar-callback route hands over
    the code + state Google sent back. Validates the state (which
    account it belongs to), exchanges the code for tokens, stores the
    connection, and runs a first import (best effort — a failed first
    import is recorded, not fatal). Returns the connected Google email. */
export async function completeGoogleCalendarConnect(
  db: any,
  code: string,
  state: string,
): Promise<{ googleEmail: string }> {
  if (!googleCalendarConfigured()) throw setupError();
  const stateRows = await db
    .select()
    .from(schema.googleCalendarOauthStates)
    .where(eq(schema.googleCalendarOauthStates.state, state));
  const stateRow = stateRows[0];
  if (!stateRow) throw new Error("That Google sign-in didn't come from Helpful Hub — try connecting again from Settings.");
  await db.delete(schema.googleCalendarOauthStates).where(eq(schema.googleCalendarOauthStates.state, state));
  if (stateRow.expiresAt.getTime() < Date.now()) {
    throw new Error("That Google sign-in expired — try connecting again from Settings.");
  }
  const accountId = stateRow.accountId;
  const body = await postForm(GOOGLE_TOKEN_URL, {
    client_id: googleCalendarClientId(),
    client_secret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET!.trim(),
    code,
    redirect_uri: googleCalendarRedirectUri(),
    grant_type: "authorization_code",
  });
  if (!body.access_token || !body.refresh_token) {
    throw new Error("Google didn't return the access needed — try connecting again from Settings.");
  }
  const googleEmail = await getGoogleUserEmail(String(body.access_token));
  const expiresAt = new Date(Date.now() + Number(body.expires_in ?? 3600) * 1000);
  const existing = await db
    .select({ id: schema.googleCalendarConnections.id })
    .from(schema.googleCalendarConnections)
    .where(eq(schema.googleCalendarConnections.accountId, accountId));
  const values = {
    googleEmail,
    accessToken: String(body.access_token),
    refreshToken: String(body.refresh_token),
    tokenExpiresAt: expiresAt,
    lastError: null,
    updatedAt: new Date(),
  };
  if (existing[0]) {
    await db
      .update(schema.googleCalendarConnections)
      .set(values)
      .where(eq(schema.googleCalendarConnections.accountId, accountId));
  } else {
    await db.insert(schema.googleCalendarConnections).values({
      accountId,
      ...values,
      createdAt: new Date(),
    });
  }
  // First import, best effort — the next hub load syncs again if it fails.
  try {
    await importGoogleEvents(db, accountId, { force: true });
  } catch (err: any) {
    await setConnectionError(db, accountId, err?.message || "The first import from Google didn't finish — it will retry on the next hub load.");
  }
  return { googleEmail };
}

/** Removes the connection and every imported event for this account.
    Google itself is untouched — the hub just forgets the tokens. */
export async function disconnectGoogleCalendar(db: any, accountId: number): Promise<void> {
  await db.delete(schema.googleCalendarEvents).where(eq(schema.googleCalendarEvents.accountId, accountId));
  await db.delete(schema.googleCalendarConnections).where(eq(schema.googleCalendarConnections.accountId, accountId));
  await db.delete(schema.googleCalendarOauthStates).where(eq(schema.googleCalendarOauthStates.accountId, accountId));
}

/* ------------------------- Google -> hub (import) ------------------------- */

export type GoogleApiEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

async function listGoogleEvents(
  accessToken: string,
  timeMinIso: string,
  timeMaxIso: string,
): Promise<GoogleApiEvent[]> {
  const out: GoogleApiEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const params = new URLSearchParams({
      singleEvents: "true",
      orderBy: "startTime",
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      maxResults: "250",
      ...(pageToken ? { pageToken } : {}),
    });
    const body = await googleFetch(`/calendars/primary/events?${params.toString()}`, accessToken);
    const items = Array.isArray(body?.items) ? (body.items as GoogleApiEvent[]) : [];
    out.push(...items);
    pageToken = body?.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

function mapGoogleEvent(item: GoogleApiEvent): {
  googleEventId: string;
  title: string;
  date: string;
  time: string | null;
  allDay: number;
  endDate: string | null;
  endTime: string | null;
  notes: string;
} | null {
  if (!item.id || item.status === "cancelled") return null;
  const title = (item.summary ?? "").trim() || "(No title)";
  const notes = (item.description ?? "").trim().slice(0, 300);
  if (item.start?.dateTime) {
    const start = isoToChicago(item.start.dateTime);
    let endTime: string | null = null;
    if (item.end?.dateTime) {
      try {
        endTime = isoToChicago(item.end.dateTime).time;
      } catch {
        endTime = null;
      }
    }
    return {
      googleEventId: item.id,
      title,
      date: start.dateKey,
      time: start.time,
      allDay: 0,
      endDate: null,
      endTime,
      notes,
    };
  }
  if (item.start?.date) {
    // All-day: Google's end date is exclusive, so a 3-day event covers
    // start .. end-1. Keep the exclusive end for the display helper.
    return {
      googleEventId: item.id,
      title,
      date: item.start.date,
      time: null,
      allDay: 1,
      endDate: item.end?.date ?? null,
      endTime: null,
      notes,
    };
  }
  return null;
}

/** Google event ids of hub events in this account's household that were
    mirrored to Google (events.googleEventId). An imported row with one
    of these ids is the hub's own mirror — the hub event already displays
    it, so importing it again would show the same event twice, once with
    a "(Google)" badge. Exact match on the stored id, plus the
    recurring-series case: Google expands a mirrored recurring event
    into instances whose ids are the series id plus "_" plus the
    instance time, so those match by prefix too. */
async function loadMirroredGoogleEventIds(db: any, accountId: number): Promise<Set<string>> {
  const accountRows = await db
    .select({ householdId: schema.accounts.householdId })
    .from(schema.accounts)
    .where(eq(schema.accounts.id, accountId));
  const householdId = accountRows[0]?.householdId;
  if (householdId == null) return new Set();
  const rows = await db
    .select({ googleEventId: schema.events.googleEventId })
    .from(schema.events)
    .where(and(eq(schema.events.householdId, householdId), isNotNull(schema.events.googleEventId)));
  return new Set(
    rows
      .map((r: any) => r.googleEventId)
      .filter((id: any): id is string => typeof id === "string" && id.length > 0),
  );
}

/** Is this imported Google event id the hub's own mirror — either the
    stored series id itself, or one instance of a mirrored recurring
    series (series id + "_" + instance time)? */
function isMirroredGoogleId(googleEventId: string, mirroredIds: Set<string>): boolean {
  for (const stored of mirroredIds) {
    if (googleEventId === stored || googleEventId.startsWith(`${stored}_`)) return true;
  }
  return false;
}

/** Imports the account's primary-calendar events (past 7 days through
    the next 90 days) into google_calendar_events, replacing the
    previous import wholesale — a re-import can never duplicate, and
    events deleted on Google disappear from the hub. Google events that
    are mirrors of hub events in this household are skipped (and any
    already-stored copies are removed): the hub event already displays
    them. Real Google events — created in Google, never mirrored by the
    hub — have no matching hub event and still import. Throttled to one
    import per 5 minutes unless `force` is set (manual Refresh). */
export async function importGoogleEvents(
  db: any,
  accountId: number,
  opts?: { force?: boolean },
): Promise<{ imported: number; removed: number; lastSyncedAt: Date }> {
  const connection = await getGoogleConnection(db, accountId);
  if (!connection) {
    throw new Error("Google Calendar isn't connected for this account — connect it in Settings first.");
  }
  const lastSyncedMs = connection.lastSyncedAt
    ? new Date(connection.lastSyncedAt).getTime()
    : 0;
  if (!opts?.force && Date.now() - lastSyncedMs < SYNC_THROTTLE_MS) {
    // Even when throttled, drop any already-stored mirrors of hub events,
    // so a duplicate the user sees now goes away on the next hub load
    // without waiting for the next full import or a manual Refresh.
    const mirroredIds = await loadMirroredGoogleEventIds(db, accountId);
    if (mirroredIds.size > 0) {
      // Instances of a mirrored recurring series carry suffixed ids, so
      // match in code (exact or series-id prefix) and delete by row id.
      const stored = await db
        .select({ id: schema.googleCalendarEvents.id, googleEventId: schema.googleCalendarEvents.googleEventId })
        .from(schema.googleCalendarEvents)
        .where(eq(schema.googleCalendarEvents.accountId, accountId));
      const mirrorRowIds = stored
        .filter((row: any) => isMirroredGoogleId(row.googleEventId, mirroredIds))
        .map((row: any) => row.id);
      if (mirrorRowIds.length > 0) {
        await db
          .delete(schema.googleCalendarEvents)
          .where(inArray(schema.googleCalendarEvents.id, mirrorRowIds));
      }
    }
    const existing = await db
      .select({ id: schema.googleCalendarEvents.id })
      .from(schema.googleCalendarEvents)
      .where(eq(schema.googleCalendarEvents.accountId, accountId));
    return { imported: existing.length, removed: 0, lastSyncedAt: new Date(lastSyncedMs) };
  }
  const { accessToken } = await getValidAccessToken(db, accountId);
  const todayKey = chicagoParts(new Date()).dateKey;
  const timeMin = new Date(chicagoWallToUtcMs(addDaysKey(todayKey, -IMPORT_PAST_DAYS), "00:00")).toISOString();
  const timeMax = new Date(chicagoWallToUtcMs(addDaysKey(todayKey, IMPORT_FUTURE_DAYS), "23:59")).toISOString();
  let items: GoogleApiEvent[];
  try {
    items = await listGoogleEvents(accessToken, timeMin, timeMax);
  } catch (err: any) {
    await setConnectionError(db, accountId, err?.message || "Couldn't read events from Google Calendar.");
    throw err;
  }
  const mapped = items.map(mapGoogleEvent).filter((m): m is NonNullable<typeof m> => m !== null);
  // Skip the hub's own mirrors: a Google event whose id matches a hub
  // event's googleEventId in this household is already displayed as the
  // hub event — including instances of a mirrored recurring series,
  // whose ids are the series id plus "_" plus the instance time. Real
  // Google events (created in Google, never mirrored by the hub) have no
  // matching hub event and still import.
  const mirroredIds = await loadMirroredGoogleEventIds(db, accountId);
  const filtered =
    mirroredIds.size > 0 ? mapped.filter((m) => !isMirroredGoogleId(m.googleEventId, mirroredIds)) : mapped;
  const now = new Date();
  const previous = await db
    .select({ id: schema.googleCalendarEvents.id })
    .from(schema.googleCalendarEvents)
    .where(eq(schema.googleCalendarEvents.accountId, accountId));
  await db.transaction(async (tx: any) => {
    await tx.delete(schema.googleCalendarEvents).where(eq(schema.googleCalendarEvents.accountId, accountId));
    for (const m of filtered) {
      await tx.insert(schema.googleCalendarEvents).values({
        accountId,
        googleEventId: m.googleEventId,
        title: m.title,
        date: m.date,
        time: m.time,
        allDay: m.allDay,
        endDate: m.endDate,
        endTime: m.endTime,
        notes: m.notes,
        lastSeenAt: now,
      });
    }
  });
  await db
    .update(schema.googleCalendarConnections)
    .set({ lastSyncedAt: now, lastError: null, updatedAt: now })
    .where(eq(schema.googleCalendarConnections.accountId, accountId));
  return { imported: filtered.length, removed: Math.max(0, previous.length - filtered.length), lastSyncedAt: now };
}

/* ------------------------- Hub -> Google (mirror) ------------------------- */

export type HubEventRow = {
  id: number;
  title: string;
  date: string;
  time: string | null;
  /** Optional end time (HH:MM, same day); null = one hour on Google. */
  endTime?: string | null;
  allDay: boolean;
  notes: string;
  googleEventId: string | null;
  /** Repeat rule, mirrored to Google as an RRULE when set. */
  repeatPattern?: string | null;
  /** Last date the rule repeats on (YYYY-MM-DD), or null for forever. */
  repeatUntil?: string | null;
};

/** RRULE for a repeating hub event, or null for a one-off. UNTIL is a
    plain date for all-day events and a UTC timestamp for timed ones,
    both inclusive of the last occurrence. */
export function recurrenceRule(event: HubEventRow): string | null {
  const pattern = event.repeatPattern ?? "none";
  if (pattern === "none") return null;
  const freq = pattern === "daily" ? "DAILY" : pattern === "monthly" ? "MONTHLY" : pattern === "yearly" ? "YEARLY" : "WEEKLY";
  const interval = pattern === "biweekly" ? ";INTERVAL=2" : "";
  let until = "";
  if (event.repeatUntil) {
    if (event.allDay || !event.time) {
      until = `;UNTIL=${event.repeatUntil.split("-").join("")}`;
    } else {
      const untilMs = chicagoWallToUtcMs(event.repeatUntil, event.time);
      const d = new Date(untilMs);
      const p = (n: number) => String(n).padStart(2, "0");
      until = `;UNTIL=${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
    }
  }
  return `RRULE:FREQ=${freq}${interval}${until}`;
}

function googleEventBody(event: HubEventRow): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: event.title,
  };
  if (event.allDay || !event.time) {
    // All-day on Google is a plain date, not a dateTime — and the end
    // date is exclusive, so it runs to the next day.
    body.start = { date: event.date };
    body.end = { date: addDaysKey(event.date, 1) };
  } else {
    const startMs = chicagoWallToUtcMs(event.date, event.time);
    body.start = { dateTime: new Date(startMs).toISOString(), timeZone: HOUSEHOLD_TIME_ZONE };
    const endMs = event.endTime
      ? chicagoWallToUtcMs(event.date, event.endTime)
      : startMs + 60 * 60 * 1000;
    body.end = { dateTime: new Date(endMs).toISOString(), timeZone: HOUSEHOLD_TIME_ZONE };
  }
  if (event.notes?.trim()) body.description = event.notes.trim().slice(0, 300);
  // Always send recurrence: a rule becomes an RRULE, and a one-off
  // sends an empty list so editing a series back to "does not repeat"
  // clears the Google copy's recurrence instead of leaving it behind.
  const rrule = recurrenceRule(event);
  body.recurrence = rrule ? [rrule] : [];
  return body;
}

/** Mirrors one hub event change to the connected Google calendar.
    Returns { googleEventId } when Google accepted it (create/update),
    or { error } with a plain message when Google refused — the caller
    keeps the hub event either way. Returns null when the account has
    no Google connection (nothing to mirror). */
export async function mirrorHubEvent(
  db: any,
  accountId: number,
  event: HubEventRow,
  op: "create" | "update" | "delete",
): Promise<{ googleEventId?: string; error?: string } | null> {
  const connection = await getGoogleConnection(db, accountId);
  if (!connection) return null;
  let accessToken: string;
  try {
    ({ accessToken } = await getValidAccessToken(db, accountId));
  } catch (err: any) {
    return { error: err?.message || "Couldn't reach Google Calendar." };
  }
  try {
    if (op === "delete") {
      if (!event.googleEventId) return null;
      try {
        await googleFetch(
          `/calendars/primary/events/${encodeURIComponent(event.googleEventId)}`,
          accessToken,
          { method: "DELETE" },
        );
      } catch (err: any) {
        // Already gone on Google — nothing left to do.
        if (err?.status === 404) return null;
        throw err;
      }
      return {};
    }
    if (op === "create" || !event.googleEventId) {
      const created = await googleFetch("/calendars/primary/events", accessToken, {
        method: "POST",
        body: googleEventBody(event),
      });
      const googleId = typeof created?.id === "string" ? created.id : null;
      if (!googleId) return { error: "Google saved the event but didn't return an id to link it with." };
      await db
        .update(schema.events)
        .set({ googleEventId: googleId })
        .where(eq(schema.events.id, event.id));
      return { googleEventId: googleId };
    }
    // update — if Google says the copy is gone, create a fresh one.
    try {
      await googleFetch(
        `/calendars/primary/events/${encodeURIComponent(event.googleEventId)}`,
        accessToken,
        { method: "PATCH", body: googleEventBody(event) },
      );
      return { googleEventId: event.googleEventId };
    } catch (err: any) {
      if (err?.status === 404) {
        const created = await googleFetch("/calendars/primary/events", accessToken, {
          method: "POST",
          body: googleEventBody(event),
        });
        const googleId = typeof created?.id === "string" ? created.id : null;
        if (!googleId) return { error: "Google saved the event but didn't return an id to link it with." };
        await db
          .update(schema.events)
          .set({ googleEventId: googleId })
          .where(eq(schema.events.id, event.id));
        return { googleEventId: googleId };
      }
      throw err;
    }
  } catch (err: any) {
    const message = err?.message || "Google Calendar didn't take the change.";
    await setConnectionError(db, accountId, message).catch(() => {});
    return { error: message };
  }
}
