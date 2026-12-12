import { z } from "zod";
/* The caller, resolved from the session token by server/index.ts.
   householdId is null only for the public actions (sign-up / sign-in /
   invite check / join), which don't act on hub data. Data actions must
   go through hid(ctx) — it throws when there is no household, so a
   request without a valid session can never read or write hub data,
   and every query is scoped to the caller's household only. */
type Ctx = {
  db: <T>() => any;
  invalidateQueries: () => void;
  tool: { weather: (q: string, opts?: any) => Promise<any> };
  householdId: number | null;
  accountId: number | null;
  sessionToken: string | null;
  /** Test-only override for the push send function used by the
      hub-add notifications; production leaves it unset and the real
      web-push send is used. */
  pushSend?: (sub: PushSubscriptionRow, payload: PushPayload) => Promise<void>;
};
function hid(ctx: Ctx): number {
  if (ctx.householdId == null) {
    throw new Error("Please sign in again — your session expired or wasn't recognised.");
  }
  return ctx.householdId;
}
/** Throws unless the caller is an owner of the household. Owner-only
    settings (tip jar, contact email) and removing logins go through
    this — the server is the real enforcement, so a member calling the
    action directly gets the same error as in the UI. */
async function requireOwner(ctx: Ctx): Promise<void> {
  if (ctx.accountId == null) {
    throw new Error("Please sign in again — your session expired or wasn't recognised.");
  }
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, ctx.accountId));
  const account = rows[0];
  if (!account || account.role !== "owner") {
    throw new Error("Only the hub owner can change this.");
  }
}

/** Household 1 is Jakwon's hub — the app owner's hub. The tip jar link
    and contact email are GLOBAL: every hub shows household 1's values,
    so people can always reach and support the app owner, and only an
    owner of household 1 may change them. Nothing is hardcoded — the
    values are read from household 1's settings rows, so Jakwon can
    still change them from his own hub's Settings. */
const APP_OWNER_HOUSEHOLD_ID = 1;

/** Throws unless the caller is an owner of household 1 (the app owner's
    hub). Used for the global settings (tip jar link, contact email). */
async function requireAppOwner(ctx: Ctx): Promise<void> {
  await requireOwner(ctx);
  if (hid(ctx) !== APP_OWNER_HOUSEHOLD_ID) {
    throw new Error("Only the app owner can change this.");
  }
}

/** Throws unless the caller is the household's CREATOR — the account
    that created the hub — with the same fallback as deleteHousehold:
    if no creator was ever recorded for this hub, or the creator's
    account is no longer in the hub (it was removed via removeAccount),
    any remaining OWNER may act instead, so a hub can never become
    unmanageable. The server is the real enforcement, so a non-creator
    calling the action directly gets the same error as in the UI. */
async function requireHubCreator(ctx: Ctx, errorMessage: string): Promise<void> {
  if (ctx.accountId == null) {
    throw new Error("Please sign in again — your session expired or wasn't recognised.");
  }
  const db = ctx.db<typeof schema>();
  const householdId = hid(ctx);
  const accountRows = await db
    .select({ id: schema.accounts.id })
    .from(schema.accounts)
    .where(eq(schema.accounts.householdId, householdId));
  const householdRows = await db
    .select()
    .from(schema.households)
    .where(eq(schema.households.id, householdId));
  const creatorId = householdRows[0]?.createdByAccountId ?? null;
  const creatorStillExists =
    creatorId != null && accountRows.some((a) => a.id === creatorId);
  const callerIsCreator = ctx.accountId === creatorId;
  if (!callerIsCreator) {
    const callerRows = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, ctx.accountId));
    const caller = callerRows[0];
    if (!caller || caller.role !== "owner" || creatorStillExists) {
      throw new Error(errorMessage);
    }
  }
}
/** The caller's own account row. Throws when there is no signed-in
    caller — the dispatcher always resolves a session first, so this
    only fails for a stale token. */
async function callerAccount(ctx: Ctx): Promise<AccountRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, ctx.accountId ?? -1));
  const account = rows[0];
  if (!account) throw new Error("Your sign-in expired — sign in again.");
  return account;
}
/** Throws when the caller is flagged as a Kid. Kids can see their own
    day and check off their own chores — everything else that writes
    to the hub goes through this, so a kid calling an action directly
    gets the same refusal as the UI. Put it first in the handler. */
async function requireNotKid(ctx: Ctx): Promise<void> {
  const account = await callerAccount(ctx);
  if (account.isKid === 1) {
    throw new Error("Children can't do that — ask a parent.");
  }
}
/** After an event, bill, or auto service is added, tell every OTHER
    person in the hub by push (the actor never gets one about their own
    add). Strictly best effort — notifyHubAdd never throws, so a push
    failure can never lose the item that was just added. */
async function notifyHouseholdOfAdd(ctx: Ctx, item: HubAddItem): Promise<void> {
  try {
    await notifyHubAdd(
      ctx.db<typeof schema>(),
      hid(ctx),
      ctx.accountId,
      item,
      ctx.pushSend ? { send: ctx.pushSend } : undefined,
    );
  } catch (err) {
    console.error("hub-add push failed:", err);
  }
}

/** Records one line of Hub News — who changed what in the hub. Strictly
    best effort, like the add-push above: a logging failure can never
    fail the mutation it describes, so this never throws. Only the last
    50 entries per household are kept; older ones are pruned on write. */
type HubActivityEntry = {
  verb: "added" | "edited" | "deleted" | "checked off";
  itemType: "event" | "bill" | "chore" | "meal" | "list" | "auto service";
  itemTitle: string;
  /** What the entry is about, so tapping it can open the item. itemDate
      is set for date-based items (events, meals); null otherwise. */
  itemId?: number;
  itemDate?: string | null;
};
async function recordHubActivity(ctx: Ctx, entry: HubActivityEntry): Promise<void> {
  try {
    if (ctx.accountId == null) return;
    const db = ctx.db<typeof schema>();
    const actorRows = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, ctx.accountId));
    const actor = actorRows[0];
    if (!actor || actor.householdId !== hid(ctx)) return;
    const actorName = String(actor.name ?? "").trim();
    if (!actorName) return;
    await db.insert(schema.hubActivity).values({
      householdId: hid(ctx),
      accountId: ctx.accountId,
      actorName,
      verb: entry.verb,
      itemType: entry.itemType,
      itemTitle: entry.itemTitle.trim().slice(0, 120),
      itemId: entry.itemId ?? null,
      itemDate: entry.itemDate ?? null,
    });
    const rows = await db
      .select({ id: schema.hubActivity.id })
      .from(schema.hubActivity)
      .where(eq(schema.hubActivity.householdId, hid(ctx)))
      .orderBy(desc(schema.hubActivity.createdAt), desc(schema.hubActivity.id));
    if (rows.length > 50) {
      for (const stale of rows.slice(50)) {
        await db.delete(schema.hubActivity).where(eq(schema.hubActivity.id, stale.id));
      }
    }
  } catch (err) {
    console.error("hub activity log failed:", err);
  }
}

type ActionsModule = Record<string, any>;
const defineAction = <T>(def: T): T => def;

import { and, asc, desc, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import * as schema from "./schema";
import { createSession, deleteSession, randomHex, sha256Hex } from "./session";
import { sendMail } from "./mailer";
import { notifyHubAdd, pushConfigured, type HubAddItem, type PushPayload, type PushSubscriptionRow } from "./push";
import * as googleCal from "./googleCalendar";
import { fetchLocalNews } from "./news";
import { verifyGoogleIdToken } from "./googleSignIn";
import { MAX_WATCHED_STOCKS, fetchQuote, normalizeSymbol, priceToCents } from "./stocks";
import {
  PASSKEY_CHALLENGE_TTL_MS,
  base64urlToPublicKey,
  newAuthenticationOptions,
  newRegistrationOptions,
  publicKeyToBase64url,
  verifyNewPasskey,
  verifyPasskeySignIn,
} from "./passkey";

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
/** Today as YYYY-MM-DD in the server's local time — past dates are not
    allowed for dated items (events, chores, meals, expenses). */
function todayKeyServer(): string {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}
const futureDateStr = dateStr.refine((v) => v >= todayKeyServer(), {
  message: "date must be today or in the future — past dates are not allowed",
});
const timeStr = z.string().regex(/^\d{2}:\d{2}$/, "time must be HH:MM");
const monthStr = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "month must be YYYY-MM");
const futureMonthStr = monthStr.refine((v) => v >= todayKeyServer().slice(0, 7), {
  message: "starting month must be this month or in the future — past months are not allowed",
});
const colorStr = z.string().trim().min(1).max(32);

const memberOut = z.object({
  id: z.number(),
  name: z.string(),
  color: z.string(),
});
/** One hub event. The color is never stored per event anymore — it is
    derived from the attendees (each person in their own color, or the
    household color when nobody is checked), so the client derives it in
    displayEventsOnDay. time is null for all-day events. */
const eventOut = z.object({
  id: z.number(),
  title: z.string(),
  date: z.string(),
  time: z.string().nullable(),
  /** Optional end time (HH:MM, same day), null when unset or all day. */
  endTime: z.string().nullable(),
  allDay: z.boolean(),
  attendeeIds: z.array(z.number()),
  notes: z.string(),
  /** Repeat rule: none | daily | weekly | biweekly | monthly. */
  repeatPattern: z.string(),
  /** Last date the rule repeats on (YYYY-MM-DD), or null for forever. */
  repeatUntil: z.string().nullable(),
});
/** One imported Google Calendar event. Imported events are shared with
    the whole household — every member sees them, labeled with the name
    of the account that connected the calendar (ownerName). time is null
    for all-day events; endDate is Google's exclusive end date, so a
    multi-day all-day event covers date .. endDate - 1. */
const googleEventOut = z.object({
  googleId: z.string(),
  accountId: z.number(),
  ownerName: z.string(),
  title: z.string(),
  date: z.string(),
  time: z.string().nullable(),
  allDay: z.boolean(),
  endDate: z.string().nullable(),
  endTime: z.string().nullable(),
  notes: z.string(),
});
/** The calling account's Google Calendar connection, or
    { connected: false } when they never connected. lastSyncedAt is an
    epoch-ms number so the client can throttle auto-refreshes. */
const googleCalendarStatusOut = z.object({
  connected: z.boolean(),
  googleEmail: z.string().nullable(),
  lastSyncedAt: z.number().nullable(),
  lastError: z.string().nullable(),
});
/** One local headline: title, the outlet it came from, the article
    link, and the published time as epoch ms (null when unknown). */
const newsItemOut = z.object({
  title: z.string(),
  source: z.string(),
  link: z.string(),
  publishedAtMs: z.number().nullable(),
});
/** The news card data — hub-wide, the same headlines for everyone.
    city is the city the headlines cover (from the saved weather
    location, Chicago when none is saved); error is a plain message when
    the feed couldn't be read, and items is empty then; headlines are
    never invented. */
/** One Hub News line: who changed what, and when. The actor name is
    snapshotted at write time, so the card reads right even if the
    account is later renamed or removed. */
const hubActivityOut = z.object({
  id: z.number(),
  actorName: z.string(),
  verb: z.enum(["added", "edited", "deleted", "checked off"]),
  itemType: z.enum(["event", "bill", "chore", "meal", "list", "auto service"]),
  itemTitle: z.string(),
  itemId: z.number().nullable(),
  itemDate: z.string().nullable(),
  createdAtMs: z.number(),
});
const newsOut = z.object({
  items: z.array(newsItemOut),
  error: z.string().nullable(),
  city: z.string(),
});
/** A live (delayed ~15 min) quote for the calling account's picked
    ticker, or nulls + an error when it couldn't be loaded. Prices are
    never invented. */
const stockQuoteOut = z.object({
  symbol: z.string(),
  name: z.string().nullable(),
  price: z.number().nullable(),
  previousClose: z.number().nullable(),
  change: z.number().nullable(),
  changePercent: z.number().nullable(),
  currency: z.string().nullable(),
});
/** One stock price reminder: "tell me when SYMBOL hits $X". fired is
    set by the push sweep the first time the price crosses the target,
    so it only ever notifies once. */
const stockAlertOut = z.object({
  id: z.number(),
  symbol: z.string(),
  targetPrice: z.number(),
  direction: z.enum(["above", "below"]),
  fired: z.boolean(),
});
/** One watched ticker with its live (delayed ~15 min) quote, or an
    error when that quote couldn't be loaded. Prices are never
    invented. */
const stockWatchedOut = z.object({
  symbol: z.string(),
  quote: stockQuoteOut.nullable(),
  quoteError: z.string().nullable(),
});
/** The calling account's stock card: their watched tickers (up to 5),
    each with its quote, and their price reminders. */
const stockOut = z.object({
  watched: z.array(stockWatchedOut),
  alerts: z.array(stockAlertOut),
});
const mealOut = z.object({
  id: z.number(),
  date: z.string(),
  slot: z.enum(["breakfast", "lunch", "dinner"]),
  dish: z.string(),
});
const choreRecurrence = z.enum([
  "none",
  "daily",
  "weekly",
  "biweekly",
  "monthly",
  "custom_days",
  "every_n_days",
  "yearly",
]);
const choreOut = z.object({
  id: z.number(),
  title: z.string(),
  assigneeMemberId: z.number().nullable(),
  dueDate: z.string(),
  priority: z.enum(["low", "normal", "high"]),
  recurrence: choreRecurrence,
  recurrenceDays: z.string().nullable(),
  recurrenceIntervalDays: z.number().nullable(),
  done: z.boolean(),
});

/* ------------------------- Chore recurrence helpers ------------------------ */
/** Weekday index Mon=0..Sun=6 for a YYYY-MM-DD key (household wall-clock). */
function weekdayMon0(key: string): number {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7;
}
function addDaysKey(key: string, n: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
function addMonthKey(key: string): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const daysInNext = new Date(y, m + 1, 0).getDate();
  const dt = new Date(y, m, Math.min(d, daysInNext));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
/** One year forward from `fromKey`, same month and day — a Feb 29 due
    date falls back to Feb 28 in non-leap years. */
function addYearKey(key: string): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const daysInMonth = new Date(y + 1, m, 0).getDate();
  const day = Math.min(d, daysInMonth);
  return `${y + 1}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** One step forward from `fromKey` under the recurrence rule. */
function stepRecurrence(
  fromKey: string,
  recurrence: string,
  days: Set<number>,
  intervalDays: number | null,
): string {
  switch (recurrence) {
    case "daily":
      return addDaysKey(fromKey, 1);
    case "weekly":
      return addDaysKey(fromKey, 7);
    case "biweekly":
      return addDaysKey(fromKey, 14);
    case "monthly":
      return addMonthKey(fromKey);
    case "yearly":
      return addYearKey(fromKey);
    case "every_n_days":
      return addDaysKey(fromKey, Math.max(2, intervalDays ?? 2));
    case "custom_days": {
      // Next day (1..7 ahead) whose weekday is one of the chosen days.
      for (let n = 1; n <= 7; n++) {
        const cand = addDaysKey(fromKey, n);
        if (days.has(weekdayMon0(cand))) return cand;
      }
      return addDaysKey(fromKey, 7);
    }
    default:
      return fromKey;
  }
}
/**
 * The next due date for a recurring chore after the occurrence due on
 * `dueKey` is checked off: step forward from that due date, skipping any
 * occurrences already in the past so a late check-off lands on the next
 * upcoming day instead of instantly being overdue again.
 */
function nextRecurringDueKey(
  dueKey: string,
  recurrence: string,
  recurrenceDays: string | null,
  intervalDays: number | null,
): string {
  const days = new Set(
    (recurrenceDays ?? "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
  );
  const today = todayKeyServer();
  let next = stepRecurrence(dueKey, recurrence, days, intervalDays);
  for (let i = 0; i < 400 && next < today; i++) {
    next = stepRecurrence(next, recurrence, days, intervalDays);
  }
  return next;
}
/** Normalise the recurrence fields a client sends into stored values. */
function normaliseRecurrence(args: {
  recurrence: z.infer<typeof choreRecurrence>;
  recurrenceDays?: string | null;
  recurrenceIntervalDays?: number | null;
}): { recurrence: z.infer<typeof choreRecurrence>; recurrenceDays: string | null; recurrenceIntervalDays: number | null } {
  if (args.recurrence === "custom_days") {
    const days = [
      ...new Set(
        (args.recurrenceDays ?? "")
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
      ),
    ].sort((a, b) => a - b);
    if (days.length === 0) {
      throw new Error("Pick at least one day of the week for a by-day chore.");
    }
    return { recurrence: "custom_days", recurrenceDays: days.join(","), recurrenceIntervalDays: null };
  }
  if (args.recurrence === "every_n_days") {
    const n = args.recurrenceIntervalDays ?? 2;
    if (!Number.isInteger(n) || n < 2 || n > 365) {
      throw new Error("Repeat interval must be between 2 and 365 days.");
    }
    return { recurrence: "every_n_days", recurrenceDays: null, recurrenceIntervalDays: n };
  }
  return { recurrence: args.recurrence, recurrenceDays: null, recurrenceIntervalDays: null };
}
const listItemOut = z.object({
  id: z.number(),
  listId: z.number(),
  /** Section inside the list; null = uncategorized. */
  categoryId: z.number().nullable(),
  text: z.string(),
  done: z.boolean(),
});
const listCategoryOut = z.object({
  id: z.number(),
  name: z.string(),
});
const listOut = z.object({
  id: z.number(),
  name: z.string(),
  categories: z.array(listCategoryOut),
  items: z.array(listItemOut),
});
const expenseOut = z.object({
  id: z.number(),
  label: z.string(),
  amountCents: z.number(),
  category: z.string(),
  date: z.string(),
  memberId: z.number().nullable(),
  shared: z.boolean(),
});
const capOut = z.object({
  category: z.string(),
  capCents: z.number(),
});
const billOut = z.object({
  id: z.number(),
  name: z.string(),
  amountCents: z.number(),
  category: z.string(),
  memberId: z.number().nullable(),
  shared: z.boolean(),
  dueDay: z.number().nullable(),
  reminderTime: z.string().nullable(),
  startMonth: z.string().nullable(),
  /** How often the bill recurs: monthly (the old behavior), weekly,
      every 2 weeks, or every N days (frequencyDays). */
  frequency: z.string(),
  frequencyDays: z.number().nullable(),
  createdAtMs: z.number(),
  // Per-bill split for shared bills: one entry per member with their
  // percent share. Empty means the bill splits equally (old bills).
  splits: z.array(z.object({ memberId: z.number(), percent: z.number() })),
});
const billPaymentOut = z.object({
  id: z.number(),
  billId: z.number(),
  monthKey: z.string(),
  /** YYYY-MM-DD (Chicago) the occurrence was marked paid — the date the
      bill moves to on the calendar. */
  paidDate: z.string(),
  /** YYYY-MM-DD of the occurrence that was paid; null on legacy rows. */
  dueKey: z.string().nullable(),
});

const billSharePaymentOut = z.object({
  id: z.number(),
  billId: z.number(),
  monthKey: z.string(),
  /** YYYY-MM-DD (Chicago) the share was marked paid. */
  paidDate: z.string(),
  /** YYYY-MM-DD of the occurrence the share was paid for; null on legacy rows. */
  dueKey: z.string().nullable(),
  memberId: z.number(),
});

const reminderOut = z.object({
  id: z.number(),
  itemType: z.enum(["event", "chore", "bill", "meal"]),
  itemKey: z.string(),
  offsetMinutes: z.number(),
});
const reminderDismissalOut = z.object({
  id: z.number(),
  reminderId: z.number(),
  occurrenceKey: z.string(),
});
const vehicleOut = z.object({
  id: z.number(),
  name: z.string(),
  year: z.number().nullable(),
  make: z.string(),
  model: z.string(),
  mileage: z.number().nullable(),
  notes: z.string(),
});
const autoTaskOut = z.object({
  id: z.number(),
  vehicleId: z.number(),
  title: z.string(),
  dueDate: z.string(),
  dueMileage: z.number().nullable(),
  costCents: z.number().nullable(),
  notes: z.string(),
  done: z.boolean(),
  completedDate: z.string().nullable(),
});

const HOME_HUB_SECTION_IDS = [
  "weather",
  "news",
  "stocks",
  "hubNews",
  "pastDue",
  "auto",
  "week",
  "schedule",
  "meals",
  "chores",
  "bills",
  "weekAhead",
  "listsBudget",
] as const;
type HomeHubSectionId = (typeof HOME_HUB_SECTION_IDS)[number];
const homeHubSectionId = z.enum(HOME_HUB_SECTION_IDS);

function parseHomeHubLayout(raw: string | undefined): {
  order: HomeHubSectionId[];
  hidden: HomeHubSectionId[];
} {
  let parsedOrder: string[] = [];
  let parsedHidden: string[] = [];
  if (raw) {
    try {
      const j = JSON.parse(raw) as { order?: unknown; hidden?: unknown };
      if (Array.isArray(j.order)) parsedOrder = j.order.filter((x): x is string => typeof x === "string");
      if (Array.isArray(j.hidden)) parsedHidden = j.hidden.filter((x): x is string => typeof x === "string");
    } catch {
      /* corrupted layout falls back to defaults */
    }
  }
  const isId = (v: string): v is HomeHubSectionId =>
    (HOME_HUB_SECTION_IDS as readonly string[]).includes(v);
  const seen = new Set<string>();
  const order: HomeHubSectionId[] = [];
  for (const id of parsedOrder) {
    if (isId(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of HOME_HUB_SECTION_IDS) {
    if (!seen.has(id)) order.push(id);
  }
  const hiddenSeen = new Set<string>();
  const hidden: HomeHubSectionId[] = [];
  for (const id of parsedHidden) {
    if (isId(id) && !hiddenSeen.has(id)) {
      hiddenSeen.add(id);
      hidden.push(id);
    }
  }
  return { order, hidden };
}

/* ------------------------- Accounts & invites ------------------------- */
/* Multiple people can log in: each person has their own account (name,
   email, salted password hash) stored on the server, and every account
   belongs to one household. Creating an account starts a brand-new,
   empty household with that account as its owner; joining with an
   invite code attaches the account to the inviter's household instead.
   A signed-in device holds a session token (see server/src/session.ts)
   and only ever sees its own household's hub. The invite loop: a
   signed-in person creates an invite code, shares it, and the invited
   person joins with that code and their own new login — then they can
   invite the next person. Passwords are never stored in plain text. */

const accountOut = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  role: z.enum(["owner", "member"]),
  /** True when this login is flagged as a Kid (see setKidFlag). */
  isKid: z.boolean(),
  /** The family member this Kid login is linked to; null when not linked. */
  memberId: z.number().nullable(),
  invitedByName: z.string().nullable(),
  createdAtMs: z.number(),
  lastLoginAtMs: z.number().nullable(),
});
const inviteOut = z.object({
  id: z.number(),
  code: z.string(),
  createdByName: z.string(),
  inviteeName: z.string().nullable(),
  inviteeEmail: z.string().nullable(),
  status: z.enum(["pending", "accepted", "revoked"]),
  acceptedByName: z.string().nullable(),
  createdAtMs: z.number(),
});
const authResponse = z.object({
  id: z.number(),
  name: z.string(),
  email: z.string(),
  role: z.enum(["owner", "member"]),
  /** True when this login is flagged as a Kid (see setKidFlag). */
  isKid: z.boolean(),
  /** Session token for this device — sent as `Authorization: Bearer`
      with every later call. The client stores it with the signed-in user. */
  sessionToken: z.string(),
  /** Only googleAccount sets this: true when the Google sign-in just
      created the account (first time), false when it signed into an
      existing one. Lets the client offer fingerprint setup once, at
      creation time only — never on a returning sign-in. */
  isNewAccount: z.boolean().optional(),
});
const inviteCheckResponse = z.object({
  valid: z.boolean(),
  inviterName: z.string().nullable(),
  householdName: z.string().nullable(),
  inviteeName: z.string().nullable(),
  inviteeEmail: z.string().nullable(),
  message: z.string(),
});
const createInviteResponse = z.object({ id: z.number(), code: z.string() });
/** One registered passkey on a login, as Settings shows it. */
const passkeyOut = z.object({
  /** The credential id (base64url) — also the remove key. */
  id: z.string(),
  /** The name the person gave this device's passkey. */
  name: z.string(),
  createdAtMs: z.number(),
});
/** The credential response the browser sends back after the device
    signs a registration challenge. Zod guards the envelope; the
    WebAuthn library re-validates every field cryptographically. */
const passkeyRegistrationResponse = z.object({
  id: z.string().min(1).max(1024),
  rawId: z.string().min(1).max(1024),
  type: z.literal("public-key"),
  response: z.object({
    attestationObject: z.string().min(1),
    clientDataJSON: z.string().min(1),
    transports: z.array(z.string()).optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
  authenticatorAttachment: z.string().optional(),
});
/** The credential response the browser sends back after the device
    signs an authentication challenge. Same note as above. */
const passkeyAuthenticationResponse = z.object({
  id: z.string().min(1).max(1024),
  rawId: z.string().min(1).max(1024),
  type: z.literal("public-key"),
  response: z.object({
    authenticatorData: z.string().min(1),
    clientDataJSON: z.string().min(1),
    signature: z.string().min(1),
    userHandle: z.string().optional(),
  }),
  clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
  authenticatorAttachment: z.string().optional(),
});

function normaliseEmail(v: string): string {
  return v.trim().toLowerCase();
}
/** Passwords are hashed with bcrypt (Bun's built-in) — the salt is
    embedded in the hash, so `password_salt` is empty for bcrypt rows.
    Older rows hold a single SHA-256 of `salt:password` (the Dec 3
    audit's finding). `verifyPassword` knows both formats: a legacy
    match upgrades the row to bcrypt on the spot, so nobody's login
    ever breaks and every password ends up bcrypt the next time its
    owner signs in. */
async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "bcrypt", cost: 10 });
}
function legacyHashPassword(password: string, salt: string): Promise<string> {
  return crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(`${salt}:${password}`))
    .then(
      (buf) =>
        [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""),
    );
}
/** "bcrypt" = the stored hash is bcrypt and the password matched.
    "legacy" = the stored hash is the old SHA-256 format and the
    password matched — the caller should re-hash with bcrypt.
    null = no match. Bcrypt hashes start with `$2`, the old format is
    64 lowercase hex chars, so the format is unambiguous. */
async function verifyPassword(
  password: string,
  account: { passwordHash: string; passwordSalt: string },
): Promise<"bcrypt" | "legacy" | null> {
  const stored = account.passwordHash;
  if (stored.startsWith("$2")) {
    return (await Bun.password.verify(password, stored)) ? "bcrypt" : null;
  }
  const legacy = await legacyHashPassword(password, account.passwordSalt);
  return legacy === stored ? "legacy" : null;
}
const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newInviteCode(): string {
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  const body = [...arr].map((b) => INVITE_ALPHABET[b % INVITE_ALPHABET.length] ?? "A").join("");
  return `HUB-${body}`;
}

/** Invite codes live for 24 hours from creation, then stop working —
    the owner just creates a fresh code. Enforced server-side in
    checkInvite and joinWithInvite, so typed codes and the clickable
    invite link (?invite=) both go through it. Any code older than 24
    hours when this deploys stops working immediately. */
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
function isInviteExpired(invite: { createdAt: Date | null }): boolean {
  return !invite.createdAt || invite.createdAt.getTime() < Date.now() - INVITE_TTL_MS;
}

/** Password-reset codes: valid for 15 minutes, single-use, dead after
    5 wrong attempts. */
const RESET_CODE_TTL_MS = 15 * 60 * 1000;
const RESET_CODE_MAX_ATTEMPTS = 5;
function newResetCode(): string {
  // A 6-digit code (100000–999999), from a cryptographic random source.
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0]! % 900000));
}

/** A verified-email proof stays good for 30 minutes after the code is
    entered — long enough to finish the sign-up form, short enough that
    a stale proof can't create an account later. */
const VERIFIED_EMAIL_TTL_MS = 30 * 60 * 1000;
/** Throws unless the email has a fresh verified-email proof (see
    verifyEmailCode). Registration consumes the proof, so it can only
    ever create one account. */
async function requireVerifiedEmail(ctx: Ctx, email: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.verifiedEmails)
    .where(eq(schema.verifiedEmails.email, email));
  const row = rows[0];
  if (!row || row.verifiedAt.getTime() < Date.now() - VERIFIED_EMAIL_TTL_MS) {
    throw new Error("Please verify your email first — we sent you a 6-digit code.");
  }
}
/** Consumes a verified-email proof after the account it verified was
    created. Call only after the account row exists, so a failed
    sign-up leaves the proof in place and the person can retry without
    verifying again. */
async function consumeVerifiedEmail(ctx: Ctx, email: string, dbOverride?: any): Promise<void> {
  const db = dbOverride ?? ctx.db<typeof schema>();
  await db.delete(schema.verifiedEmails).where(eq(schema.verifiedEmails.email, email));
}
function normaliseInviteCode(v: string): string {
  return v.trim().toUpperCase().replace(/[\s_]+/g, "-");
}
type AccountRow = typeof schema.accounts.$inferSelect;
function toAccountOut(a: AccountRow): z.infer<typeof accountOut> {
  return {
    id: a.id,
    name: a.name,
    email: a.email,
    role: a.role,
    isKid: a.isKid === 1,
    memberId: a.memberId ?? null,
    invitedByName: a.invitedByName ?? null,
    createdAtMs: a.createdAt.getTime(),
    lastLoginAtMs: a.lastLoginAt ? a.lastLoginAt.getTime() : null,
  };
}
async function createHousehold(ctx: Ctx, name: string | null): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .insert(schema.households)
    .values({ name })
    .returning({ id: schema.households.id });
  const row = rows[0];
  if (!row) throw new Error("That household couldn't be created. Try again.");
  await seedExampleData(db, row.id);
  return row.id;
}

/** A few clearly-marked example items so a brand-new hub's first screens
    aren't empty. Every name starts with "Example:" and each item deletes
    like any other. Only ever called for a just-created household —
    existing households are never touched. Best-effort: a seeding hiccup
    must never block signup. */
async function seedExampleData(db: any, householdId: number): Promise<void> {
  try {
    const today = todayKeyServer();
    const addDays = (key: string, days: number) => {
      const d = new Date(`${key}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const tomorrow = addDays(today, 1);
    const dueDay = ((Number(today.slice(8, 10)) + 4) % 28) + 1;
    await db.insert(schema.bills).values({
      householdId,
      name: "Example: Electric bill",
      amountCents: 9640,
      category: "Utilities",
      isShared: 1,
      dueDay,
    });
    await db.insert(schema.events).values({
      householdId,
      title: "Example: Dentist appointment",
      date: tomorrow,
      time: "14:00",
      allDay: 0,
      color: "#38BDF8",
      notes: "Example event — delete it anytime.",
    });
    await db.insert(schema.chores).values({
      householdId,
      title: "Example: Take out the trash",
      dueDate: tomorrow,
    });
    await db.insert(schema.mealPlans).values({
      householdId,
      date: today,
      slot: "dinner",
      dish: "Example: Spaghetti",
    });
    const listRows = await db
      .insert(schema.lists)
      .values({ householdId, name: "Groceries" })
      .returning({ id: schema.lists.id });
    const listId = listRows[0]?.id;
    if (listId) {
      await db.insert(schema.listItems).values([
        { householdId, listId, text: "Example: Milk" },
        { householdId, listId, text: "Example: Eggs" },
        { householdId, listId, text: "Example: Bread" },
      ]);
    }
  } catch {
    // Examples are a nicety, not a requirement — never fail signup for them.
  }
}

/** The display name of one household (its `household_name` setting),
    or null when it hasn't been named. */
async function householdNameFor(db: any, householdId: number): Promise<string | null> {
  const nameRows = await db
    .select()
    .from(schema.settings)
    .where(
      and(
        eq(schema.settings.householdId, householdId),
        eq(schema.settings.key, "household_name"),
      ),
    );
  const value = nameRows[0]?.value?.trim();
  return value ? value : null;
}

async function createAccountRow(
  ctx: Ctx,
  args: {
    name: string;
    email: string;
    password: string;
    invitedByName: string | null;
    householdId: number;
    role: "owner" | "member";
    /** Set for accounts whose email was verified (a 6-digit code, or
        Google sign-in). Defaults to 0 — unverified. */
    emailVerified?: boolean;
  },
  /** When set, every write runs on this handle (a drizzle transaction)
      instead of the plain client, so the caller can commit or roll the
      account back together with its own writes. */
  dbOverride?: any,
): Promise<z.infer<typeof authResponse>> {
  const db = dbOverride ?? ctx.db<typeof schema>();
  const email = normaliseEmail(args.email);
  const existing = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.email, email));
  if (existing[0]) {
    throw new Error(
      "An account with that email already exists — sign in with it instead, or use a different email.",
    );
  }
  const passwordHash = await hashPassword(args.password);
  const rows = await db
    .insert(schema.accounts)
    .values({
      householdId: args.householdId,
      name: args.name.trim(),
      email,
      passwordHash,
      passwordSalt: "",
      emailVerified: args.emailVerified ? 1 : 0,
      role: args.role,
      invitedByName: args.invitedByName,
      lastLoginAt: new Date(),
    })
    .returning();
  const row = rows[0];
  if (!row) throw new Error("That account couldn't be created. Try again.");
  // An owner account created in a hub with no creator yet IS the hub's
  // creator (registerAccount and first-time Google sign-in both create
  // the household first, then its owner account). Join-with-invite
  // accounts are members, so they never touch this.
  if (args.role === "owner") {
    await db
      .update(schema.households)
      .set({ createdByAccountId: row.id })
      .where(and(eq(schema.households.id, args.householdId), isNull(schema.households.createdByAccountId)));
  }
  ctx.invalidateQueries();
  const sessionToken = await createSession(db, row.id);
  return { id: row.id, name: row.name, email: row.email, role: row.role, isKid: row.isKid === 1, sessionToken };
}

const hubResponse = z.object({
  homeHubOrder: z.array(z.string()),
  homeHubHidden: z.array(z.string()),
  members: z.array(memberOut),
  events: z.array(eventOut),
  meals: z.array(mealOut),
  chores: z.array(choreOut),
  lists: z.array(listOut),
  expenses: z.array(expenseOut),
  monthlyBudgetCents: z.number().nullable(),
  categoryCaps: z.array(capOut),
  bills: z.array(billOut),
  billPayments: z.array(billPaymentOut),
  billSharePayments: z.array(billSharePaymentOut),
  weatherLocation: z.string().nullable(),
  reminders: z.array(reminderOut),
  reminderDismissals: z.array(reminderDismissalOut),
  vehicles: z.array(vehicleOut),
  autoTasks: z.array(autoTaskOut),
  householdName: z.string().nullable(),
  householdId: z.number(),
  /** The household's own color — whole-household events show in this
      color (see displayEventsOnDay on the client). */
  householdColor: z.string(),
  /** Background palette id for the whole hub (Settings → Appearance);
      "navy" is the default theme. Everyone in the hub sees it. */
  backgroundColor: z.string(),
  /** Account id of the person who created this hub (null when unknown —
      only the creator may delete the hub; see deleteHousehold). */
  creatorAccountId: z.number().nullable(),
  tipJarUrl: z.string().nullable(),
  tipJarHidden: z.boolean(),
  contactEmail: z.string().nullable(),
  accounts: z.array(accountOut),
  invites: z.array(inviteOut),
  /** Imported Google Calendar events — only the calling account's own,
      never anyone else's. Empty when they never connected. */
  googleEvents: z.array(googleEventOut),
  googleCalendar: googleCalendarStatusOut,
  /** Chicago headlines — hub-wide, the same for everyone. */
  news: newsOut,
  /** The calling account's own stock pick, quote, and price reminders. */
  stock: stockOut,
  /** Hub News — the last 5 things changed in the hub, and who did them. */
  hubNews: z.array(hubActivityOut),
});

const weatherDayOut = z.object({
  date: z.string().nullable(),
  summary: z.string().nullable(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  precipitationChance: z.number().nullable(),
});
const weatherSourceOut = z.object({ title: z.string(), url: z.string() });
const weatherResponse = z.object({
  savedLocation: z.string().nullable(),
  location: z.string().nullable(),
  summary: z.string().nullable(),
  temperature: z.number().nullable(),
  unit: z.string(),
  description: z.string().nullable(),
  feelsLike: z.number().nullable(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  humidityPercent: z.number().nullable(),
  precipitationChance: z.number().nullable(),
  wind: z.string().nullable(),
  forecast: z.array(weatherDayOut),
  alerts: z.array(z.string()),
  sources: z.array(weatherSourceOut),
  error: z.string().nullable(),
});

/** Throws unless the row with this id belongs to the caller's household.
    Used before creating or re-linking a child row (list item, auto task,
    bill payment, member link) so a caller can't attach anything to
    another household's list, vehicle, bill, or family member by id. */
async function requireRowInHousehold(
  ctx: Ctx,
  table: any,
  id: number,
  label: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.householdId, hid(ctx)), eq(table.id, id)));
  if (!rows[0]) throw new Error(`${label} doesn't exist in this household.`);
}

/** Validates an event's attendee list (every id must be a member of this
    household) and returns the legacy columns the events table still
    carries for one release: color = first attendee's color in member
    order, else the household color; memberId = first attendee or null.
    Nothing reads those columns anymore — they only stay truthful in
    case an older bundle or a rollback looks at them. */
async function eventAttendeeLegacy(
  ctx: Ctx,
  attendeeIds: number[],
): Promise<{ color: string; memberId: number | null }> {
  const db = ctx.db<typeof schema>();
  const householdRows = await db
    .select()
    .from(schema.households)
    .where(eq(schema.households.id, hid(ctx)));
  const householdColor = householdRows[0]?.color ?? "#38BDF8";
  if (attendeeIds.length === 0) return { color: householdColor, memberId: null };
  const members = await db
    .select()
    .from(schema.familyMembers)
    .where(eq(schema.familyMembers.householdId, hid(ctx)))
    .orderBy(asc(schema.familyMembers.id));
  const byId = new Map(members.map((m) => [m.id, m]));
  for (const id of attendeeIds) {
    if (!byId.has(id)) throw new Error("That family member doesn't exist in this household.");
  }
  const first = members.find((m) => attendeeIds.includes(m.id));
  return { color: first?.color ?? householdColor, memberId: first?.id ?? null };
}

/** Replaces an event's attendee rows with the checked list (empty =
    whole household, so no rows). Called after the event itself is saved. */
async function saveEventAttendees(ctx: Ctx, eventId: number, attendeeIds: number[]): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.delete(schema.eventAttendees).where(eq(schema.eventAttendees.eventId, eventId));
  const unique = [...new Set(attendeeIds)];
  for (const memberId of unique) {
    await db.insert(schema.eventAttendees).values({ eventId, memberId });
  }
}

// How often a bill recurs: monthly, weekly, every 2 weeks, or every N
// days (frequencyDays). Monthly is the old behavior.
const billFrequencyInput = z.enum(["once", "monthly", "weekly", "biweekly", "every_x_days", "yearly"]);

// One split entry per member: their percent share of a shared bill.
const billSplitInput = z.array(
  z.object({
    memberId: z.number().int().positive(),
    percent: z.number().int().min(0).max(100),
  }),
).max(50);

// A shared bill's splits must add up to 100% when any are given, and
// every split member must belong to this household. No splits at all
// means the bill splits equally (the old behavior). Personal bills
// never keep splits.
async function validateBillSplits(
  ctx: Ctx,
  shared: boolean,
  splits: { memberId: number; percent: number }[],
): Promise<void> {
  if (!shared || splits.length === 0) return;
  const total = splits.reduce((n, s) => n + s.percent, 0);
  if (total !== 100) {
    throw new Error("Bill split percentages must add up to 100%.");
  }
  for (const s of splits) {
    await requireRowInHousehold(ctx, schema.familyMembers, s.memberId, "That family member");
  }
}

async function saveBillSplits(
  ctx: Ctx,
  billId: number,
  splits: { memberId: number; percent: number }[],
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.delete(schema.billSplits).where(eq(schema.billSplits.billId, billId));
  const seen = new Set<number>();
  for (const s of splits) {
    if (seen.has(s.memberId)) continue;
    seen.add(s.memberId);
    await db.insert(schema.billSplits).values({ billId, memberId: s.memberId, percent: s.percent });
  }
}

// Each member's percent share of a bill: the bill's split rows when it
// has them, otherwise an equal split among the household's members. A
// member with no row on a split bill pays 0% and is left out.
async function billSharePercents(
  ctx: Ctx,
  billId: number,
): Promise<{ memberId: number; percent: number }[]> {
  const db = ctx.db<typeof schema>();
  const [splitRows, memberRows] = await Promise.all([
    db.select().from(schema.billSplits).where(eq(schema.billSplits.billId, billId)),
    db
      .select({ id: schema.familyMembers.id })
      .from(schema.familyMembers)
      .where(eq(schema.familyMembers.householdId, hid(ctx)))
      .orderBy(asc(schema.familyMembers.id)),
  ]);
  if (splitRows.length > 0) {
    return splitRows
      .filter((s) => s.percent > 0)
      .map((s) => ({ memberId: s.memberId, percent: s.percent }));
  }
  const n = memberRows.length;
  if (n === 0) return [];
  const base = Math.floor(100 / n);
  const remainder = 100 - base * n;
  return memberRows.map((m, i) => ({ memberId: m.id, percent: base + (i < remainder ? 1 : 0) }));
}

async function deleteRemindersFor(ctx: Ctx, itemType: string, itemKey: string) {
  const db = ctx.db<typeof schema>();
  const h = hid(ctx);
  const rows = await db
    .select()
    .from(schema.reminders)
    .where(
      and(
        eq(schema.reminders.householdId, h),
        eq(schema.reminders.itemType, itemType),
        eq(schema.reminders.itemKey, itemKey),
      ),
    );
  for (const r of rows) {
    await db
      .delete(schema.reminderDismissals)
      .where(
        and(
          eq(schema.reminderDismissals.householdId, h),
          eq(schema.reminderDismissals.reminderId, r.id),
        ),
      );
  }
  if (rows.length > 0) {
    await db
      .delete(schema.reminders)
      .where(
        and(
          eq(schema.reminders.householdId, h),
          eq(schema.reminders.itemType, itemType),
          eq(schema.reminders.itemKey, itemKey),
        ),
      );
  }
}

const okResponse = z.object({ ok: z.literal(true) });

/** Stores a one-time WebAuthn challenge. Registration challenges use
    the id `reg-<accountId>` (one outstanding per account — a fresh
    options call replaces the last); authentication challenges use a
    random id that goes back to the client. Expired rows are swept on
    the way in so abandoned attempts don't pile up. */
async function storePasskeyChallenge(
  db: any,
  opts: { id: string; accountId: number | null; purpose: "registration" | "authentication"; challenge: string },
): Promise<string> {
  await db.delete(schema.passkeyChallenges).where(lt(schema.passkeyChallenges.expiresAt, new Date()));
  await db.delete(schema.passkeyChallenges).where(eq(schema.passkeyChallenges.id, opts.id));
  await db.insert(schema.passkeyChallenges).values({
    id: opts.id,
    accountId: opts.accountId,
    purpose: opts.purpose,
    challenge: opts.challenge,
    expiresAt: new Date(Date.now() + PASSKEY_CHALLENGE_TTL_MS),
    createdAt: new Date(),
  });
  return opts.id;
}

/** Takes a stored challenge (single-use: the row is deleted whether
    the check succeeds or not) and returns its challenge string plus
    the account it belonged to, or throws when there is none, it is
    for the other purpose, or it expired. */
async function takePasskeyChallenge(
  db: any,
  id: string,
  purpose: "registration" | "authentication",
): Promise<{ challenge: string; accountId: number | null }> {
  const rows = await db
    .select()
    .from(schema.passkeyChallenges)
    .where(eq(schema.passkeyChallenges.id, id));
  const row = rows[0];
  if (row) {
    await db.delete(schema.passkeyChallenges).where(eq(schema.passkeyChallenges.id, id));
  }
  if (!row || row.purpose !== purpose || row.expiresAt.getTime() < Date.now()) {
    throw new Error("That fingerprint step expired — start again.");
  }
  return { challenge: row.challenge, accountId: row.accountId };
}

/** Deletes every passkey and outstanding challenge for one account —
    used when a login is removed or leaves, so its fingerprints die
    with it. Called with the account id from the removal handlers. */
async function deletePasskeysForAccount(db: any, accountId: number): Promise<void> {
  await db.delete(schema.passkeys).where(eq(schema.passkeys.accountId, accountId));
  await db.delete(schema.passkeyChallenges).where(eq(schema.passkeyChallenges.accountId, accountId));
}
const idResponse = z.object({ id: z.number() });
/** Event save responses also carry the Google mirror outcome: null
    when there is no Google connection or the mirror worked, otherwise
    a plain message — the hub event itself always saved. */
const idWithGoogleSyncResponse = z.object({ id: z.number(), googleSyncError: z.string().nullable() });
const okWithGoogleSyncResponse = z.object({ ok: z.literal(true), googleSyncError: z.string().nullable() });

export const Actions = {
  getHub: defineAction({
    description:
      "Returns the full household hub state: family members, events, meal plans, chores, lists with items, expenses, the monthly budget target, recurring bills, vehicles and auto maintenance tasks, and which monthly bill occurrences are marked paid.",
    request: z.object({}),
    response: hubResponse,
    async handler(ctx): Promise<z.infer<typeof hubResponse>> {
      const db = ctx.db<typeof schema>();
      const [members, events, meals, chores, lists, items, listCategoryRows, expenses, budget, caps, bills, payments, weatherLoc, reminderRows, dismissalRows, vehicleRows, autoTaskRows, householdNameRows, backgroundRows, homeLayoutRows, tipJarRows, contactRows, tipJarHiddenRows, accountRows, inviteRows, householdRows, googleConnectionRows, googleEventRows, stockPickRows, stockAlertRows, hubActivityRows, attendeeRows, billSplitRows, sharePayments] =
        await Promise.all([
          db.select().from(schema.familyMembers).where(eq(schema.familyMembers.householdId, hid(ctx))).orderBy(asc(schema.familyMembers.id)),
          db.select().from(schema.events).where(eq(schema.events.householdId, hid(ctx))).orderBy(asc(schema.events.date), asc(schema.events.time)),
          db.select().from(schema.mealPlans).where(eq(schema.mealPlans.householdId, hid(ctx))).orderBy(asc(schema.mealPlans.date)),
          db.select().from(schema.chores).where(eq(schema.chores.householdId, hid(ctx))).orderBy(asc(schema.chores.dueDate), asc(schema.chores.id)),
          db.select().from(schema.lists).where(eq(schema.lists.householdId, hid(ctx))).orderBy(asc(schema.lists.id)),
          db.select().from(schema.listItems).where(eq(schema.listItems.householdId, hid(ctx))).orderBy(asc(schema.listItems.id)),
          db.select().from(schema.listCategories).where(eq(schema.listCategories.householdId, hid(ctx))).orderBy(asc(schema.listCategories.id)),
          db.select().from(schema.expenses).where(eq(schema.expenses.householdId, hid(ctx))).orderBy(asc(schema.expenses.date), asc(schema.expenses.id)),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "monthly_budget_cents"))),
          db.select().from(schema.categoryCaps).where(eq(schema.categoryCaps.householdId, hid(ctx))).orderBy(asc(schema.categoryCaps.category)),
          db.select().from(schema.bills).where(eq(schema.bills.householdId, hid(ctx))).orderBy(asc(schema.bills.id)),
          db.select().from(schema.billPayments).where(eq(schema.billPayments.householdId, hid(ctx))).orderBy(asc(schema.billPayments.id)),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "weather_location"))),
          db.select().from(schema.reminders).where(eq(schema.reminders.householdId, hid(ctx))).orderBy(asc(schema.reminders.id)),
          db.select().from(schema.reminderDismissals).where(eq(schema.reminderDismissals.householdId, hid(ctx))).orderBy(asc(schema.reminderDismissals.id)),
          db.select().from(schema.vehicles).where(eq(schema.vehicles.householdId, hid(ctx))).orderBy(asc(schema.vehicles.id)),
          db.select().from(schema.autoTasks).where(eq(schema.autoTasks.householdId, hid(ctx))).orderBy(asc(schema.autoTasks.dueDate), asc(schema.autoTasks.id)),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "household_name"))),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "background_color"))),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "home_hub_layout"))),
          // Global settings: the tip jar link and contact email always
          // come from household 1 (the app owner's hub), for every caller.
          // A hub's own rows for these keys, if any, are ignored.
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "tip_jar_url"))),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "contact_email"))),
          db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "tip_jar_hidden"))),
          db.select().from(schema.accounts).where(eq(schema.accounts.householdId, hid(ctx))).orderBy(asc(schema.accounts.id)),
          db.select().from(schema.invites).where(eq(schema.invites.householdId, hid(ctx))).orderBy(asc(schema.invites.id)),
          db.select().from(schema.households).where(eq(schema.households.id, hid(ctx))),
          // Google Calendar: the CONNECTION stays per-account (only the
          // account that connected it sees its own connection controls
          // in Settings), but imported events are shared with the whole
          // household — every member sees every connected calendar's
          // events, labeled with the owner's name. Join through accounts
          // to scope by household. Null accountId (public callers) gets
          // nothing; getHub requires a session anyway.
          ctx.accountId != null
            ? db.select().from(schema.googleCalendarConnections).where(eq(schema.googleCalendarConnections.accountId, ctx.accountId))
            : Promise.resolve([]),
          ctx.accountId != null
            ? db
                .select({ event: schema.googleCalendarEvents, ownerName: schema.accounts.name })
                .from(schema.googleCalendarEvents)
                .innerJoin(schema.accounts, eq(schema.accounts.id, schema.googleCalendarEvents.accountId))
                .where(eq(schema.accounts.householdId, hid(ctx)))
                .orderBy(asc(schema.googleCalendarEvents.date), asc(schema.googleCalendarEvents.time))
            : Promise.resolve([]),
          // The caller's own stock pick + price reminders (per account,
          // never shared — each person watches their own ticker).
          ctx.accountId != null
            ? db
                .select()
                .from(schema.stockPicks)
                .where(eq(schema.stockPicks.accountId, ctx.accountId))
                .orderBy(asc(schema.stockPicks.updatedAt))
            : Promise.resolve([]),
          ctx.accountId != null
            ? db
                .select()
                .from(schema.stockAlerts)
                .where(eq(schema.stockAlerts.accountId, ctx.accountId))
                .orderBy(asc(schema.stockAlerts.createdAt))
            : Promise.resolve([]),
          // Hub News: the household's last 5 changes, newest first.
          db
            .select()
            .from(schema.hubActivity)
            .where(eq(schema.hubActivity.householdId, hid(ctx)))
            .orderBy(desc(schema.hubActivity.createdAt), desc(schema.hubActivity.id))
            .limit(5),
          // Event attendees: who is checked on each event. Joined
          // through the event so only this household's rows come back.
          db
            .select({ eventId: schema.eventAttendees.eventId, memberId: schema.eventAttendees.memberId })
            .from(schema.eventAttendees)
            .innerJoin(schema.events, eq(schema.events.id, schema.eventAttendees.eventId))
            .where(eq(schema.events.householdId, hid(ctx))),
          // Bill splits: each member's percent share of a shared bill.
          // Joined through the bill so only this household's rows come back.
          db
            .select({ billId: schema.billSplits.billId, memberId: schema.billSplits.memberId, percent: schema.billSplits.percent })
            .from(schema.billSplits)
            .innerJoin(schema.bills, eq(schema.bills.id, schema.billSplits.billId))
            .where(eq(schema.bills.householdId, hid(ctx))),
          db.select().from(schema.billSharePayments).where(eq(schema.billSharePayments.householdId, hid(ctx))).orderBy(asc(schema.billSharePayments.id)),
        ]);
      // Kid Safe View (see setKidFlag): a kid only ever sees their own
      // day and their own chores. The client hides the tabs and cards
      // too, but the server is the real enforcement — a kid calling
      // getHub directly gets this same filtered hub, never the
      // household's bills, budget, lists, stocks, or other people's
      // chores and events. An unlinked kid (no linked family member)
      // gets empty lists everywhere, not the household's data.
      const callerRow = ctx.accountId != null ? accountRows.find((a) => a.id === ctx.accountId) : undefined;
      const isKidCaller = callerRow?.isKid === 1;
      const kidMemberId = isKidCaller ? (callerRow?.memberId ?? null) : null;
      const visibleEvents = !isKidCaller
        ? events
        : kidMemberId == null
          ? []
          : events.filter((e) => {
              const ids = attendeeRows.filter((a) => a.eventId === e.id).map((a) => a.memberId);
              // No attendees checked = a whole-household event.
              return ids.length === 0 || ids.includes(kidMemberId);
            });
      const visibleChores = !isKidCaller ? chores : kidMemberId == null ? [] : chores.filter((c) => c.assigneeMemberId === kidMemberId);
      const visibleMeals = !isKidCaller ? meals : kidMemberId == null ? [] : meals;
      const visibleLists = isKidCaller ? [] : lists;
      const visibleExpenses = isKidCaller ? [] : expenses;
      const visibleCaps = isKidCaller ? [] : caps;
      const visibleBills = isKidCaller ? [] : bills;
      const visiblePayments = isKidCaller ? [] : payments;
      const visibleSharePayments = isKidCaller ? [] : sharePayments;
      const visibleReminders = isKidCaller ? [] : reminderRows;
      const visibleDismissals = isKidCaller ? [] : dismissalRows;
      const visibleVehicles = isKidCaller ? [] : vehicleRows;
      const visibleAutoTasks = isKidCaller ? [] : autoTaskRows;
      const visibleAccounts = isKidCaller ? accountRows.filter((a) => a.id === ctx.accountId) : accountRows;
      const visibleInvites = isKidCaller ? [] : inviteRows;
      const visibleGoogleEvents = !isKidCaller ? googleEventRows : kidMemberId == null ? [] : googleEventRows;
      const visibleGoogleConnections = isKidCaller ? [] : googleConnectionRows;
      const visibleStockPicks = isKidCaller ? [] : stockPickRows;
      const visibleStockAlerts = isKidCaller ? [] : stockAlertRows;
      const visibleHubNews = isKidCaller ? [] : hubActivityRows;
      const budgetRow = budget[0];
      const parsed = budgetRow ? Number.parseInt(budgetRow.value, 10) : NaN;
      const weatherLocation = weatherLoc[0]?.value?.trim() ? weatherLoc[0].value.trim() : null;
      const householdName = householdNameRows[0]?.value?.trim() ? householdNameRows[0].value.trim() : null;
      const backgroundColor = backgroundRows[0]?.value?.trim() ? backgroundRows[0].value.trim() : "navy";
      const tipJarUrl = tipJarRows[0]?.value?.trim() ? tipJarRows[0].value.trim() : null;
      const tipJarHidden = tipJarHiddenRows[0]?.value?.trim() === "1";
      const contactEmail = contactRows[0]?.value?.trim() ? contactRows[0].value.trim() : null;
      const homeLayout = parseHomeHubLayout(homeLayoutRows[0]?.value);
      // News (hub-wide, for the saved weather location) and the caller's
      // stock quotes are best-effort: a failed fetch never fails the whole
      // hub load — the cards show an honest error instead.
      const newsResult = await fetchLocalNews(weatherLocation);
      // One quote per watched ticker (the 60-second cache in fetchQuote
      // means the push sweep's fetches usually reuse these).
      const stockWatched: z.infer<typeof stockWatchedOut>[] = [];
      for (const pick of visibleStockPicks) {
        try {
          const q = await fetchQuote(pick.symbol);
          stockWatched.push({
            symbol: pick.symbol,
            quote: {
              symbol: q.symbol,
              name: q.name,
              price: q.price,
              previousClose: q.previousClose,
              change: q.change,
              changePercent: q.changePercent,
              currency: q.currency,
            },
            quoteError: null,
          });
        } catch (e: any) {
          stockWatched.push({
            symbol: pick.symbol,
            quote: null,
            quoteError:
              e?.message || "The stock price couldn't be loaded right now. Try again in a bit.",
          });
        }
      }
      return {
        homeHubOrder: homeLayout.order as string[],
        homeHubHidden: homeLayout.hidden as string[],
        members: members.map((m) => ({ id: m.id, name: m.name, color: m.color })),
        events: visibleEvents.map((e) => ({
          id: e.id,
          title: e.title,
          date: e.date,
          time: e.time ?? null,
          endTime: e.endTime ?? null,
          allDay: e.allDay === 1,
          attendeeIds: attendeeRows
            .filter((a) => a.eventId === e.id)
            .map((a) => a.memberId)
            .sort((a, b) => a - b),
          notes: e.notes,
          repeatPattern: e.repeatPattern ?? "none",
          repeatUntil: e.repeatUntil ?? null,
        })),
        meals: visibleMeals.map((m) => ({ id: m.id, date: m.date, slot: m.slot, dish: m.dish })),
        chores: visibleChores.map((c) => ({
          id: c.id,
          title: c.title,
          assigneeMemberId: c.assigneeMemberId ?? null,
          dueDate: c.dueDate,
          priority: c.priority,
          recurrence: c.recurrence,
          recurrenceDays: c.recurrenceDays ?? null,
          recurrenceIntervalDays: c.recurrenceIntervalDays ?? null,
          done: c.done === 1,
        })),
        lists: visibleLists.map((l) => ({
          id: l.id,
          name: l.name,
          categories: listCategoryRows
            .filter((c) => c.listId === l.id)
            .map((c) => ({ id: c.id, name: c.name })),
          items: items
            .filter((i) => i.listId === l.id)
            .map((i) => ({ id: i.id, listId: i.listId, categoryId: i.categoryId ?? null, text: i.text, done: i.done === 1 })),
        })),
        expenses: visibleExpenses.map((e) => ({
          id: e.id,
          label: e.label,
          amountCents: e.amountCents,
          category: e.category,
          date: e.date,
          memberId: e.memberId ?? null,
          shared: e.isShared === 1,
        })),
        monthlyBudgetCents: isKidCaller ? null : Number.isFinite(parsed) ? parsed : null,
        categoryCaps: visibleCaps.map((c) => ({ category: c.category, capCents: c.capCents })),
        bills: visibleBills.map((b) => ({
          id: b.id,
          name: b.name,
          amountCents: b.amountCents,
          category: b.category,
          memberId: b.memberId ?? null,
          shared: b.isShared === 1,
          dueDay: b.dueDay ?? null,
          reminderTime: b.reminderTime ?? null,
          startMonth: b.startMonth ?? null,
          frequency: b.frequency ?? "monthly",
          frequencyDays: b.frequencyDays ?? null,
          createdAtMs: b.createdAt.getTime(),
          splits: billSplitRows
            .filter((s) => s.billId === b.id)
            .map((s) => ({ memberId: s.memberId, percent: s.percent }))
            .sort((a, b2) => a.memberId - b2.memberId),
        })),
        billPayments: visiblePayments.map((p) => ({
          id: p.id,
          billId: p.billId,
          monthKey: p.monthKey,
          paidDate: googleCal.chicagoParts(p.createdAt).dateKey,
          dueKey: p.dueKey ?? null,
        })),
        billSharePayments: visibleSharePayments.map((p) => ({
          id: p.id,
          billId: p.billId,
          monthKey: p.monthKey,
          paidDate: googleCal.chicagoParts(p.createdAt).dateKey,
          dueKey: p.dueKey ?? null,
          memberId: p.memberId,
        })),
        weatherLocation,
        reminders: visibleReminders
          .filter(
            (r): r is typeof r & { itemType: "event" | "chore" | "bill" | "meal" } =>
              r.itemType === "event" || r.itemType === "chore" || r.itemType === "bill" || r.itemType === "meal",
          )
          .map((r) => ({
            id: r.id,
            itemType: r.itemType,
            itemKey: r.itemKey,
            offsetMinutes: r.offsetMinutes,
          })),
        reminderDismissals: visibleDismissals.map((d) => ({
          id: d.id,
          reminderId: d.reminderId,
          occurrenceKey: d.occurrenceKey,
        })),
        vehicles: visibleVehicles.map((v) => ({
          id: v.id,
          name: v.name,
          year: v.year ?? null,
          make: v.make,
          model: v.model,
          mileage: v.mileage ?? null,
          notes: v.notes,
        })),
        autoTasks: visibleAutoTasks.map((t) => ({
          id: t.id,
          vehicleId: t.vehicleId,
          title: t.title,
          dueDate: t.dueDate,
          dueMileage: t.dueMileage ?? null,
          costCents: t.costCents ?? null,
          notes: t.notes,
          done: t.done === 1,
          completedDate: t.completedDate ?? null,
        })),
        householdName,
        householdId: hid(ctx),
        householdColor: householdRows[0]?.color ?? "#38BDF8",
        backgroundColor,
        creatorAccountId: householdRows[0]?.createdByAccountId ?? null,
        tipJarUrl,
        tipJarHidden,
        contactEmail,
        accounts: visibleAccounts.map(toAccountOut),
        invites: visibleInvites.map((i) => ({
          id: i.id,
          code: i.code,
          createdByName: i.createdByName,
          inviteeName: i.inviteeName ?? null,
          inviteeEmail: i.inviteeEmail ?? null,
          status: i.status,
          acceptedByName: i.acceptedByName ?? null,
          createdAtMs: i.createdAt.getTime(),
        })),
        googleEvents: visibleGoogleEvents.map(({ event: g, ownerName }) => ({
          googleId: g.googleEventId,
          accountId: g.accountId,
          ownerName,
          title: g.title,
          date: g.date,
          time: g.time ?? null,
          allDay: g.allDay === 1,
          endDate: g.endDate ?? null,
          endTime: g.endTime ?? null,
          notes: g.notes,
        })),
        googleCalendar: (() => {
          const conn = visibleGoogleConnections[0];
          if (!conn || !conn.refreshToken) {
            return { connected: false, googleEmail: null, lastSyncedAt: null, lastError: conn?.lastError ?? null };
          }
          return {
            connected: true,
            googleEmail: conn.googleEmail,
            lastSyncedAt: conn.lastSyncedAt ? new Date(conn.lastSyncedAt).getTime() : null,
            lastError: conn.lastError ?? null,
          };
        })(),
        news: { items: newsResult.items, error: newsResult.error, city: newsResult.city },
        hubNews: visibleHubNews.map((a) => ({
          id: a.id,
          actorName: a.actorName,
          verb: a.verb,
          itemType: a.itemType,
          itemTitle: a.itemTitle,
          itemId: a.itemId,
          itemDate: a.itemDate,
          createdAtMs: a.createdAt.getTime(),
        })),
        stock: {
          watched: stockWatched,
          alerts: visibleStockAlerts.map((a) => ({
            id: a.id,
            symbol: a.symbol,
            targetPrice: a.targetPriceCents / 100,
            direction: a.direction === "above" ? ("above" as const) : ("below" as const),
            fired: a.fired === 1,
          })),
        },
      };
    },
  }),

  /** App-wide usage totals, for the hub creator only. The numbers come
      from the whole app (every household), not just the caller's hub —
      and only the CREATOR may see them: the server refuses everyone
      else, so other owners, members, and children never get the
      numbers at all. Plain totals only — no names, emails, or any
      per-person detail. */
  getAppUsage: defineAction({
    description:
      "App-wide usage totals: total logins, total households, and logins created in the last 30 days. Only the hub creator may call it — the server refuses everyone else, so the numbers are never visible to other owners, members, or children. Plain totals only, no names or emails.",
    request: z.object({}),
    response: z.object({
      totalAccounts: z.number(),
      totalHouseholds: z.number(),
      accountsLast30Days: z.number(),
    }),
    async handler(ctx) {
      // Creator check, tightened to the app owner's hub (household 1):
      // requireHubCreator alone would also pass the creator of any other
      // hub, but these are app-wide totals and only Jakwon — the creator
      // of household 1 — may see them. The second owner login of his own
      // hub is not the creator, so it is refused too.
      await requireHubCreator(ctx, "Only the hub creator can see app usage.");
      if (hid(ctx) !== APP_OWNER_HOUSEHOLD_ID) {
        throw new Error("Only the hub creator can see app usage.");
      }
      const db = ctx.db<typeof schema>();
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const [accountRows, householdRows, recentRows] = await Promise.all([
        db.select({ n: sql<number>`count(*)` }).from(schema.accounts),
        db.select({ n: sql<number>`count(*)` }).from(schema.households),
        db
          .select({ n: sql<number>`count(*)` })
          .from(schema.accounts)
          .where(gte(schema.accounts.createdAt, thirtyDaysAgo)),
      ]);
      return {
        totalAccounts: Number(accountRows[0]?.n ?? 0),
        totalHouseholds: Number(householdRows[0]?.n ?? 0),
        accountsLast30Days: Number(recentRows[0]?.n ?? 0),
      };
    },
  }),

  registerAccount: defineAction({
    description:
      "Creates a new login account — and a brand-new, empty household for it (name, email, password). The account becomes the owner of its own hub, so nobody else's household is ever visible. To join a hub someone already made, use an invite code instead. The email must have been verified first with a 6-digit code (see requestEmailVerification) — the proof is consumed when the account is created. Fails if the email already has an account.",
    request: z.object({
      name: z.string().trim().min(2).max(60),
      email: z.string().trim().email().max(200),
      password: z.string().min(8).max(200),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<z.infer<typeof authResponse>> {
      // Email verification first — no proof, no account, and no
      // household is created for a sign-up that can't finish.
      const email = normaliseEmail(args.email);
      await requireVerifiedEmail(ctx, email);
      // Creating an account starts a new household — it never joins
      // anyone else's hub.
      const householdId = await createHousehold(ctx, null);
      const account = await createAccountRow(ctx, { ...args, invitedByName: null, householdId, role: "owner", emailVerified: true });
      await consumeVerifiedEmail(ctx, email);
      return account;
    },
  }),

  loginAccount: defineAction({
    description:
      "Signs in with an existing account's email and password and returns that account. Fails with one generic message whether no account exists for the email or the password doesn't match, so the sign-in page can't be used to check which emails have accounts.",
    request: z.object({
      email: z.string().trim().email().max(200),
      password: z.string().min(1).max(200),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<z.infer<typeof authResponse>> {
      const db = ctx.db<typeof schema>();
      const email = normaliseEmail(args.email);
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.email, email));
      const account = rows[0];
      if (!account) {
        throw new Error("Email or password doesn't match. Check both and try again.");
      }
      const check = await verifyPassword(args.password, account);
      if (!check) {
        throw new Error("Email or password doesn't match. Check both and try again.");
      }
      if (check === "legacy") {
        // Old SHA-256 row and the password just proved itself — upgrade
        // the stored hash to bcrypt now, so the next sign-in is bcrypt.
        const passwordHash = await hashPassword(args.password);
        await db
          .update(schema.accounts)
          .set({ passwordHash, passwordSalt: "" })
          .where(eq(schema.accounts.id, account.id));
      }
      await db
        .update(schema.accounts)
        .set({ lastLoginAt: new Date() })
        .where(eq(schema.accounts.id, account.id));
      ctx.invalidateQueries();
      const sessionToken = await createSession(ctx.db(), account.id);
      return { id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid === 1, sessionToken };
    },
  }),

  googleAccount: defineAction({
    description:
      "Google sign-in: verifies the Google ID token server-side (signature, audience, expiry, verified email) and only then finds the account for the token's email, creating one (with an unusable random password) the first time — a first-time Google sign-in starts a brand-new household owned by that account — and returns it with a session token. The client sends ONLY the credential; the email and name come from Google's verified token response, never from client-supplied args. Used by the Continue with Google button so that sign-in is a real server account too.",
    request: z.object({
      credential: z.string().trim().min(1).max(8192),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<z.infer<typeof authResponse>> {
      const db = ctx.db<typeof schema>();
      const verified = await verifyGoogleIdToken(args.credential);
      const email = normaliseEmail(verified.email);
      const name = verified.name || email.split("@")[0] || "User";
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.email, email));
      const account = rows[0];
      if (account) {
        await db
          .update(schema.accounts)
          .set({ lastLoginAt: new Date(), emailVerified: 1 })
          .where(eq(schema.accounts.id, account.id));
        ctx.invalidateQueries();
        const sessionToken = await createSession(ctx.db(), account.id);
        return { id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid === 1, sessionToken, isNewAccount: false };
      }
      const householdId = await createHousehold(ctx, null);
      const created = await createAccountRow(ctx, {
        name,
        email,
        password: randomHex(24),
        invitedByName: null,
        householdId,
        role: "owner",
        // Google already verified this email address — no code needed.
        emailVerified: true,
      });
      return { ...created, isNewAccount: true };
    },
  }),

  logoutAccount: defineAction({
    description:
      "Signs out the current session so its token can't be used again. The account and its household stay exactly as they are.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx: Ctx): Promise<z.infer<typeof okResponse>> {
      await deleteSession(ctx.db(), ctx.sessionToken);
      return { ok: true };
    },
  }),

  /* ------------------------- Passkeys (fingerprint / face sign-in) ------------------------- */
  /* A passkey lets a person sign in with their device's fingerprint or
     face instead of typing a password. The flows are the standard
     WebAuthn ceremonies, via @simplewebauthn/server — no hand-rolled
     crypto. Registration happens while signed in (Settings); sign-in
     happens from the sign-in page without an email, because a
     discoverable credential says which account answered. Every step is
     verified server-side against a single-use challenge that dies
     after 5 minutes, and a passkey only ever signs in the account it
     was registered to. Password and Google sign-in are untouched. */

  passkeyRegistrationOptions: defineAction({
    description:
      "Starts adding a fingerprint/face sign-in to the caller's own login: returns WebAuthn registration options for the device to sign. The challenge is stored server-side for 5 minutes and must come back signed. Only the signed-in person can add a passkey to their own login.",
    request: z.object({}),
    response: z.object({ options: z.any() }),
    async handler(ctx): Promise<{ options: unknown }> {
      const account = await callerAccount(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.passkeys.id })
        .from(schema.passkeys)
        .where(eq(schema.passkeys.accountId, account.id));
      const options = await newRegistrationOptions(
        account,
        existing.map((p) => p.id),
      );
      await storePasskeyChallenge(db, {
        id: `reg-${account.id}`,
        accountId: account.id,
        purpose: "registration",
        challenge: options.challenge,
      });
      return { options };
    },
  }),

  passkeyRegister: defineAction({
    description:
      "Finishes adding a fingerprint/face sign-in: verifies the device's signed registration response against the stored challenge and saves the passkey's public key to the caller's own login. The private key never leaves the device. Fails when the challenge expired or the response doesn't verify.",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      response: passkeyRegistrationResponse,
    }),
    response: passkeyOut,
    async handler(ctx, args): Promise<z.infer<typeof passkeyOut>> {
      const account = await callerAccount(ctx);
      const db = ctx.db<typeof schema>();
      const { challenge } = await takePasskeyChallenge(db, `reg-${account.id}`, "registration");
      const credential = await verifyNewPasskey(challenge, args.response);
      const dup = await db
        .select({ id: schema.passkeys.id })
        .from(schema.passkeys)
        .where(eq(schema.passkeys.id, credential.id));
      if (dup[0]) {
        throw new Error("That fingerprint is already added to this login.");
      }
      const now = new Date();
      await db.insert(schema.passkeys).values({
        id: credential.id,
        accountId: account.id,
        publicKey: publicKeyToBase64url(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ? JSON.stringify(credential.transports) : null,
        name: args.name,
        createdAt: now,
      });
      ctx.invalidateQueries();
      return { id: credential.id, name: args.name, createdAtMs: now.getTime() };
    },
  }),

  passkeyAuthenticationOptions: defineAction({
    description:
      "Starts a fingerprint/face sign-in from the sign-in page: returns WebAuthn authentication options plus a challenge id to send back with the answer. No email needed — the device's passkey says which account is signing in. The challenge lives for 5 minutes and is single-use.",
    request: z.object({}),
    response: z.object({ challengeId: z.string(), options: z.any() }),
    async handler(ctx): Promise<{ challengeId: string; options: unknown }> {
      const db = ctx.db<typeof schema>();
      const options = await newAuthenticationOptions();
      const challengeId = await storePasskeyChallenge(db, {
        id: randomHex(16),
        accountId: null,
        purpose: "authentication",
        challenge: options.challenge,
      });
      return { challengeId, options };
    },
  }),

  passkeyAuthenticate: defineAction({
    description:
      "Finishes a fingerprint/face sign-in: verifies the device's signed answer against the stored challenge and the stored public key for the passkey that answered. Only the account that passkey was registered to is signed in — a passkey can never open anyone else's login. Returns the account with a session token, exactly like password sign-in. Fails when the challenge expired, the passkey isn't known, or the signature doesn't verify.",
    request: z.object({
      challengeId: z.string().min(1).max(128),
      response: passkeyAuthenticationResponse,
    }),
    response: authResponse,
    async handler(ctx, args): Promise<z.infer<typeof authResponse>> {
      const db = ctx.db<typeof schema>();
      const { challenge } = await takePasskeyChallenge(db, args.challengeId, "authentication");
      const rows = await db
        .select()
        .from(schema.passkeys)
        .where(eq(schema.passkeys.id, args.response.id));
      const passkey = rows[0];
      if (!passkey) {
        throw new Error("No fingerprint is set up for that login yet — sign in with your password first, then add one in Settings.");
      }
      const accountRows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, passkey.accountId));
      const account = accountRows[0];
      if (!account) {
        throw new Error("That fingerprint sign-in couldn't be verified. Try again.");
      }
      // Belt and braces on top of the signature check: when the
      // authenticator says which user answered, it must be the account
      // this passkey was registered to. (Discoverable credentials
      // always carry it; a missing one still verifies by credential
      // id alone, which is already bound to this account.)
      const userHandle = args.response.response.userHandle;
      if (userHandle) {
        const answeredAccountId = Buffer.from(userHandle, "base64url").toString("utf-8");
        if (answeredAccountId !== String(account.id)) {
          throw new Error("That fingerprint sign-in couldn't be verified. Try again.");
        }
      }
      const { newCounter } = await verifyPasskeySignIn(
        challenge,
        {
          id: passkey.id,
          publicKey: base64urlToPublicKey(passkey.publicKey),
          counter: passkey.counter,
          transports: passkey.transports ? (JSON.parse(passkey.transports) as string[]) : undefined,
        },
        args.response,
      );
      await db
        .update(schema.passkeys)
        .set({ counter: newCounter })
        .where(eq(schema.passkeys.id, passkey.id));
      await db
        .update(schema.accounts)
        .set({ lastLoginAt: new Date() })
        .where(eq(schema.accounts.id, account.id));
      ctx.invalidateQueries();
      const sessionToken = await createSession(ctx.db(), account.id);
      return { id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid === 1, sessionToken };
    },
  }),

  listPasskeys: defineAction({
    description:
      "Lists the fingerprint/face sign-ins on the caller's own login, so Settings can show them with a remove button. A person only ever sees their own passkeys.",
    request: z.object({}),
    response: z.object({ passkeys: z.array(passkeyOut) }),
    async handler(ctx): Promise<{ passkeys: z.infer<typeof passkeyOut>[] }> {
      const account = await callerAccount(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.passkeys)
        .where(eq(schema.passkeys.accountId, account.id))
        .orderBy(asc(schema.passkeys.createdAt));
      return {
        passkeys: rows.map((p) => ({ id: p.id, name: p.name, createdAtMs: p.createdAt.getTime() })),
      };
    },
  }),

  removePasskey: defineAction({
    description:
      "Removes a fingerprint/face sign-in from the caller's own login. The passkey stops working immediately; the password (and Google sign-in) keep working, and the login itself stays. Removing someone else's passkey is impossible — the delete is scoped to the caller's own account.",
    request: z.object({ id: z.string().min(1).max(1024) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const account = await callerAccount(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.passkeys)
        .where(and(eq(schema.passkeys.id, args.id), eq(schema.passkeys.accountId, account.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  /* ------------------------- Web push subscriptions ------------------------- */
  /* A signed-in browser saves its push subscription (endpoint + the
     browser's public p256dh/auth keys) so due reminders can reach it
     even when the hub isn't open. One row per endpoint: re-subscribing
     the same browser replaces its old row. Each account only ever
     manages its own subscriptions. */

  savePushSubscription: defineAction({
    description:
      "Saves this browser's web-push subscription for the signed-in account, so due reminders can be pushed to it when the hub isn't open. Requires the VAPID keys to be set on the server.",
    request: z.object({
      endpoint: z.string().trim().url().max(2000),
      p256dh: z.string().trim().min(1).max(200),
      auth: z.string().trim().min(1).max(200),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      if (!pushConfigured()) {
        throw new Error("Push notifications aren't set up yet — the app owner needs to add the VAPID keys first.");
      }
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const db = ctx.db<typeof schema>();
      // One row per endpoint: a fresh subscribe from the same browser
      // replaces its old keys instead of duplicating the row.
      await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.endpoint, args.endpoint));
      await db.insert(schema.pushSubscriptions).values({
        accountId: ctx.accountId,
        endpoint: args.endpoint,
        p256dh: args.p256dh,
        auth: args.auth,
      });
      return { ok: true };
    },
  }),

  removePushSubscription: defineAction({
    description:
      "Forgets one of the signed-in account's web-push subscriptions (or all of them when no endpoint is given), so it stops receiving pushes. An account can only remove its own subscriptions.",
    request: z.object({ endpoint: z.string().trim().url().max(2000).optional() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const db = ctx.db<typeof schema>();
      if (args.endpoint) {
        await db
          .delete(schema.pushSubscriptions)
          .where(
            and(
              eq(schema.pushSubscriptions.accountId, ctx.accountId),
              eq(schema.pushSubscriptions.endpoint, args.endpoint),
            ),
          );
      } else {
        await db
          .delete(schema.pushSubscriptions)
          .where(eq(schema.pushSubscriptions.accountId, ctx.accountId));
      }
      return { ok: true };
    },
  }),

  /* ------------------------- Google Calendar sync ------------------------- */
  /* The caller's own phone calendar (Google Calendar) and the hub
     calendar, kept in sync. Imported Google events are stored per
     account and shown only to that account — never to the rest of the
     household. Hub events are mirrored to the connected Google
     calendar on create/edit/delete (see addEvent/updateEvent/
     deleteEvent); a mirror failure never loses the hub event. */

  getGoogleCalendarAuthUrl: defineAction({
    description:
      "Starts connecting Google Calendar: returns the Google authorization URL to send the browser to. The Google sign-in the app already uses only proves identity — calendar access needs this separate authorization.",
    request: z.object({}),
    response: z.object({ url: z.string() }),
    async handler(ctx): Promise<{ url: string }> {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      return googleCal.startGoogleCalendarConnect(ctx.db<typeof schema>(), ctx.accountId);
    },
  }),

  syncGoogleCalendar: defineAction({
    description:
      "Imports the connected account's Google Calendar events (past 7 days through the next 90 days) into the hub. Throttled to one import per 5 minutes unless forced (the Refresh button). Returns how many events came in.",
    request: z.object({ force: z.boolean().default(false) }),
    response: z.object({
      imported: z.number(),
      removed: z.number(),
      lastSyncedAt: z.number(),
    }),
    async handler(ctx, args) {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const result = await googleCal.importGoogleEvents(ctx.db<typeof schema>(), ctx.accountId, {
        force: args.force,
      });
      ctx.invalidateQueries();
      return { imported: result.imported, removed: result.removed, lastSyncedAt: result.lastSyncedAt.getTime() };
    },
  }),

  disconnectGoogleCalendar: defineAction({
    description:
      "Disconnects Google Calendar for the signed-in account: forgets its Google tokens and deletes its imported events from the hub. Google itself is untouched — the hub just stops syncing.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      await googleCal.disconnectGoogleCalendar(ctx.db<typeof schema>(), ctx.accountId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  requestEmailVerification: defineAction({
    description:
      "Emails a 6-digit verification code to an email that doesn't have an account yet, so sign-up can prove the address is real before the account is created. The code expires in 15 minutes and is single-use. Fails if the email already has an account.",
    request: z.object({ email: z.string().trim().email().max(200) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const email = normaliseEmail(args.email);
      const existing = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.email, email));
      if (existing[0]) {
        throw new Error("That email already has an account — sign in instead.");
      }
      // A fresh code replaces any earlier unused one for this email.
      await db
        .update(schema.emailVerificationCodes)
        .set({ used: 1 })
        .where(
          and(
            eq(schema.emailVerificationCodes.email, email),
            eq(schema.emailVerificationCodes.used, 0),
          ),
        );
      const code = newResetCode();
      const codeHash = await sha256Hex(code);
      await db.insert(schema.emailVerificationCodes).values({
        email,
        codeHash,
        expiresAt: new Date(Date.now() + RESET_CODE_TTL_MS),
      });
      // If email sending isn't configured this throws a clear error — the
      // code row stays, but nothing was sent, so a fresh code is needed
      // once sending is set up.
      await sendMail({
        to: email,
        subject: "Your Helpful Hub verification code",
        text: [
          `Hi,`,
          ``,
          `Your Helpful Hub verification code is: ${code}`,
          ``,
          `Enter it on the sign-in page within 15 minutes to verify your email address and finish creating your account. If you don't see it, check your spam folder. If you didn't ask for this, just ignore this email — no account has been created.`,
        ].join("\n"),
      });
      return { ok: true };
    },
  }),

  verifyEmailCode: defineAction({
    description:
      "Checks a 6-digit verification code emailed by requestEmailVerification. The code expires after 15 minutes, is single-use, and dies after 5 wrong attempts. On success the email is marked verified for 30 minutes, so registerAccount or joinWithInvite can create the account.",
    request: z.object({
      email: z.string().trim().email().max(200),
      code: z.string().trim().min(6).max(6),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const email = normaliseEmail(args.email);
      const code = args.code.trim();
      const rows = await db
        .select()
        .from(schema.emailVerificationCodes)
        .where(
          and(
            eq(schema.emailVerificationCodes.email, email),
            eq(schema.emailVerificationCodes.used, 0),
          ),
        )
        .orderBy(desc(schema.emailVerificationCodes.id))
        .limit(1);
      const record = rows[0];
      if (!record) {
        throw new Error("That code isn't valid — check it and try again, or ask for a new code.");
      }
      if (record.expiresAt.getTime() < Date.now()) {
        throw new Error("That code has expired — ask for a new one.");
      }
      if (record.attempts >= RESET_CODE_MAX_ATTEMPTS) {
        throw new Error("Too many wrong tries for that code — ask for a new one.");
      }
      const codeHash = await sha256Hex(code);
      if (codeHash !== record.codeHash) {
        await db
          .update(schema.emailVerificationCodes)
          .set({ attempts: record.attempts + 1 })
          .where(eq(schema.emailVerificationCodes.id, record.id));
        throw new Error("That code doesn't match — check it and try again.");
      }
      await db.transaction(async (tx) => {
        await tx
          .update(schema.emailVerificationCodes)
          .set({ used: 1 })
          .where(eq(schema.emailVerificationCodes.id, record.id));
        await tx
          .delete(schema.verifiedEmails)
          .where(eq(schema.verifiedEmails.email, email));
        await tx.insert(schema.verifiedEmails).values({
          email,
          verifiedAt: new Date(),
        });
      });
      return { ok: true };
    },
  }),

  requestPasswordReset: defineAction({
    description:
      "Emails a 6-digit password-reset code to the account for that email, from the app owner's Gmail. Always returns ok — it never says whether an email has an account. The code expires in 15 minutes and is single-use.",
    request: z.object({ email: z.string().trim().email().max(200) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const email = normaliseEmail(args.email);
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.email, email));
      const account = rows[0];
      // No account for this email: still return ok so nobody can probe
      // which emails have accounts.
      if (!account) return { ok: true };
      // A fresh code replaces any earlier unused one for this account.
      await db
        .update(schema.passwordResetCodes)
        .set({ used: 1 })
        .where(
          and(
            eq(schema.passwordResetCodes.accountId, account.id),
            eq(schema.passwordResetCodes.used, 0),
          ),
        );
      const code = newResetCode();
      const codeHash = await sha256Hex(code);
      await db.insert(schema.passwordResetCodes).values({
        accountId: account.id,
        email,
        codeHash,
        expiresAt: new Date(Date.now() + RESET_CODE_TTL_MS),
      });
      // If email sending isn't configured this throws a clear error — the
      // code row stays, but nothing was sent, so a fresh code is needed
      // once sending is set up.
      await sendMail({
        to: email,
        subject: "Your Helpful Hub password reset code",
        text: [
          `Hi ${account.name},`,
          ``,
          `Your Helpful Hub password reset code is: ${code}`,
          ``,
          `Enter it on the sign-in page within 15 minutes to choose a new password. If you didn't ask for this, just ignore this email — your password hasn't changed.`,
        ].join("\n"),
      });
      return { ok: true };
    },
  }),

  resetPassword: defineAction({
    description:
      "Resets an account's password with a 6-digit code emailed by requestPasswordReset. The code expires after 15 minutes, is single-use, and dies after 5 wrong attempts. On success every existing sign-in for the account stops working, so old sessions can't keep using the old password.",
    request: z.object({
      email: z.string().trim().email().max(200),
      code: z.string().trim().min(6).max(6),
      newPassword: z.string().min(8).max(200),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const email = normaliseEmail(args.email);
      const code = args.code.trim();
      const rows = await db
        .select()
        .from(schema.passwordResetCodes)
        .where(
          and(
            eq(schema.passwordResetCodes.email, email),
            eq(schema.passwordResetCodes.used, 0),
          ),
        )
        .orderBy(desc(schema.passwordResetCodes.id))
        .limit(1);
      const record = rows[0];
      if (!record) {
        throw new Error("That code isn't valid — check it and try again, or ask for a new code.");
      }
      if (record.expiresAt.getTime() < Date.now()) {
        throw new Error("That code has expired — ask for a new one.");
      }
      if (record.attempts >= RESET_CODE_MAX_ATTEMPTS) {
        throw new Error("Too many wrong tries for that code — ask for a new one.");
      }
      const codeHash = await sha256Hex(code);
      if (codeHash !== record.codeHash) {
        await db
          .update(schema.passwordResetCodes)
          .set({ attempts: record.attempts + 1 })
          .where(eq(schema.passwordResetCodes.id, record.id));
        throw new Error("That code doesn't match — check it and try again.");
      }
      const accounts = await db
        .select()
        .from(schema.accounts)
        .where(eq(schema.accounts.id, record.accountId));
      const account = accounts[0];
      if (!account) {
        throw new Error("That account no longer exists — create a new one instead.");
      }
      const passwordHash = await hashPassword(args.newPassword);
      await db.transaction(async (tx) => {
        await tx
          .update(schema.accounts)
          .set({ passwordHash, passwordSalt: "" })
          .where(eq(schema.accounts.id, account.id));
        await tx
          .update(schema.passwordResetCodes)
          .set({ used: 1 })
          .where(eq(schema.passwordResetCodes.id, record.id));
        await tx.delete(schema.sessions).where(eq(schema.sessions.accountId, account.id));
      });
      return { ok: true };
    },
  }),

  createInvite: defineAction({
    description:
      "Creates an invite into the caller's own household for the invite loop: returns a shareable invite code (like HUB-K7M2QX), valid for 24 hours. Owner-only — members and kids can't invite people into the hub. The owner shares the code however they like; the invited person enters it on the sign-in page and creates their own login in that household. Optionally addressed to one person's name/email.",
    request: z.object({
      createdByName: z.string().trim().min(1).max(60),
      createdByEmail: z.string().trim().email().max(200),
      inviteeName: z.string().trim().max(60).default(""),
      inviteeEmail: z.string().trim().max(200).default(""),
    }),
    response: createInviteResponse,
    async handler(ctx, args): Promise<z.infer<typeof createInviteResponse>> {
      await requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      if (args.inviteeEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.inviteeEmail)) {
        throw new Error("That invite email doesn't look right. Check it, or leave it blank to invite anyone with the code.");
      }
      let code = newInviteCode();
      for (let attempt = 0; attempt < 5; attempt++) {
        const clash = await db
          .select({ id: schema.invites.id })
          .from(schema.invites)
          .where(eq(schema.invites.code, code));
        if (!clash[0]) break;
        code = newInviteCode();
      }
      const rows = await db
        .insert(schema.invites)
        .values({
          householdId: hid(ctx),
          code,
          createdByName: args.createdByName,
          createdByEmail: normaliseEmail(args.createdByEmail),
          inviteeName: args.inviteeName ? args.inviteeName : null,
          inviteeEmail: args.inviteeEmail ? normaliseEmail(args.inviteeEmail) : null,
        })
        .returning({ id: schema.invites.id, code: schema.invites.code });
      const row = rows[0];
      if (!row) throw new Error("createInvite: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id, code: row.code };
    },
  }),

  checkInvite: defineAction({
    description:
      "Checks an invite code on the sign-in page before joining: says whether the code is a live pending invite, who invited them, and the household name, so the Join form can greet the invited person. Never creates anything.",
    request: z.object({ code: z.string().trim().min(1).max(20) }),
    response: inviteCheckResponse,
    async handler(ctx, args): Promise<z.infer<typeof inviteCheckResponse>> {
      const db = ctx.db<typeof schema>();
      const code = normaliseInviteCode(args.code);
      const rows = await db
        .select()
        .from(schema.invites)
        .where(eq(schema.invites.code, code));
      const invite = rows[0];
      if (!invite) {
        return {
          valid: false,
          inviterName: null,
          householdName: null,
          inviteeName: null,
          inviteeEmail: null,
          message: "That invite code wasn't found. Check the code and try again — codes look like HUB-K7M2QX.",
        };
      }
      // The household name comes from the inviter's household, so the
      // Join form greets the person with the right hub.
      const householdName = await householdNameFor(db, invite.householdId);
      if (invite.status === "accepted") {
        return {
          valid: false,
          inviterName: invite.createdByName,
          householdName,
          inviteeName: invite.inviteeName ?? null,
          inviteeEmail: invite.inviteeEmail ?? null,
          message: "This invite expired — ask for a new one.",
        };
      }
      if (invite.status === "revoked") {
        return {
          valid: false,
          inviterName: invite.createdByName,
          householdName,
          inviteeName: invite.inviteeName ?? null,
          inviteeEmail: invite.inviteeEmail ?? null,
          message: "That invite was cancelled by the person who sent it. Ask them for a new code.",
        };
      }
      if (isInviteExpired(invite)) {
        return {
          valid: false,
          inviterName: invite.createdByName,
          householdName,
          inviteeName: invite.inviteeName ?? null,
          inviteeEmail: invite.inviteeEmail ?? null,
          message: "This invite expired — ask for a new one.",
        };
      }
      return {
        valid: true,
        inviterName: invite.createdByName,
        householdName,
        inviteeName: invite.inviteeName ?? null,
        inviteeEmail: invite.inviteeEmail ?? null,
        message: `${invite.createdByName} invited you to join this hub. Create your login below and you're in.`,
      };
    },
  }),

  joinWithInvite: defineAction({
    description:
      "Joins the inviter's household with an invite code: creates the invited person's own login account in that household, consumes the invite (marking it accepted and recording who joined) in the same transaction, and returns the new account so they are signed in. The code is single-use — once consumed it can never be used again, and a second try reports the invite as expired. This is what closes the invite loop — once in, they can create invites of their own. The email must have been verified first with a 6-digit code (see requestEmailVerification) — the proof is consumed when the account is created.",
    request: z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(60),
      email: z.string().trim().email().max(200),
      password: z.string().min(8).max(200),
    }),
    response: authResponse,
    async handler(ctx, args): Promise<z.infer<typeof authResponse>> {
      const db = ctx.db<typeof schema>();
      const code = normaliseInviteCode(args.code);
      const rows = await db
        .select()
        .from(schema.invites)
        .where(eq(schema.invites.code, code));
      const invite = rows[0];
      if (!invite) {
        throw new Error("That invite code wasn't found. Check the code and try again.");
      }
      if (invite.status === "accepted") {
        throw new Error("This invite expired — ask for a new one.");
      }
      if (invite.status === "revoked") {
        throw new Error("That invite was cancelled. Ask the person who invited you for a new code.");
      }
      if (isInviteExpired(invite)) {
        throw new Error("This invite expired — ask for a new one.");
      }
      // Email verification first — no proof, no account.
      const email = normaliseEmail(args.email);
      await requireVerifiedEmail(ctx, email);
      // The new account joins the inviter's household — it never starts
      // a household of its own. Account creation and consuming the
      // invite happen in one transaction, and the consume only lands
      // while the invite is still pending: a second join racing this
      // one finds nothing to consume, throws, and its account rolls
      // back with it. A failed join (bad email, duplicate account)
      // rolls the consume back too, so the code stays usable.
      const account = await db.transaction(async (tx) => {
        const created = await createAccountRow(
          ctx,
          {
            name: args.name,
            email: args.email,
            password: args.password,
            invitedByName: invite.createdByName,
            householdId: invite.householdId,
            role: "member",
            emailVerified: true,
          },
          tx,
        );
        const consumed = await tx
          .update(schema.invites)
          .set({
            status: "accepted",
            acceptedByName: created.name,
            acceptedByEmail: created.email,
            acceptedAt: new Date(),
          })
          .where(and(eq(schema.invites.id, invite.id), eq(schema.invites.status, "pending")))
          .returning({ id: schema.invites.id });
        if (!consumed[0]) {
          throw new Error("This invite expired — ask for a new one.");
        }
        await consumeVerifiedEmail(ctx, email, tx);
        return created;
      });
      ctx.invalidateQueries();
      return account;
    },
  }),

  revokeInvite: defineAction({
    description:
      "Cancels a pending invite so its code can no longer be used to join. Accepted invites are kept as the record of who invited whom.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.invites)
        .set({ status: "revoked" })
        .where(
          and(
            eq(schema.invites.id, args.id),
            eq(schema.invites.status, "pending"),
            eq(schema.invites.householdId, hid(ctx)),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  removeAccount: defineAction({
    description:
      "Removes one person's login account so they can no longer sign in. Only the login is removed — the household's hub and everything in it (bills, chores, meals, events) stay exactly as they are. Only a hub owner can remove logins, and the last owner login cannot be removed, so the hub always keeps an owner.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const all = await db
        .select({ id: schema.accounts.id, role: schema.accounts.role })
        .from(schema.accounts)
        .where(eq(schema.accounts.householdId, hid(ctx)));
      if (all.length <= 1 && all[0]?.id === args.id) {
        throw new Error("This is the only login left — add another person's login before removing it, so the hub always has a way in.");
      }
      const target = all.find((a) => a.id === args.id);
      if (target?.role === "owner" && all.filter((a) => a.role === "owner").length <= 1) {
        throw new Error("This is the only owner login left — the hub always needs an owner, so make another login an owner before removing this one.");
      }
      // A removed login's sessions stop working immediately, and its
      // Google Calendar connection + imported events go with it — the
      // tokens belong to that login alone.
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, args.id));
      await db.delete(schema.googleCalendarEvents).where(eq(schema.googleCalendarEvents.accountId, args.id));
      await db.delete(schema.googleCalendarConnections).where(eq(schema.googleCalendarConnections.accountId, args.id));
      await db.delete(schema.googleCalendarOauthStates).where(eq(schema.googleCalendarOauthStates.accountId, args.id));
      await deletePasskeysForAccount(db, args.id);
      await db
        .delete(schema.accounts)
        .where(and(eq(schema.accounts.id, args.id), eq(schema.accounts.householdId, hid(ctx))));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setKidFlag: defineAction({
    description:
      "Marks a login as a Child (or unmarks it) and links it to one of the household's family members. Only a hub OWNER can do this — a child can never change their own flag or anyone else's. A Child login sees only its linked member's chores and events, and the server refuses child accounts from financial and admin actions. Owners (including the hub creator) can never be marked as children. A child with no linked member sees an empty state, not the household's data. Unmarking a child clears the link.",
    request: z.object({
      id: z.number().int().positive(),
      isKid: z.boolean(),
      memberId: z.number().int().positive().nullable(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.accounts)
        .where(and(eq(schema.accounts.householdId, hid(ctx)), eq(schema.accounts.id, args.id)));
      const target = rows[0];
      if (!target) {
        throw new Error("That login isn't in this hub anymore.");
      }
      if (target.role === "owner") {
        throw new Error("Owners can't be marked as children — only regular member logins can.");
      }
      if (args.isKid) {
        if (args.memberId != null) {
          const members = await db
            .select()
            .from(schema.familyMembers)
            .where(and(eq(schema.familyMembers.householdId, hid(ctx)), eq(schema.familyMembers.id, args.memberId)));
          if (!members[0]) {
            throw new Error("That family member isn't in this hub anymore.");
          }
        }
        await db
          .update(schema.accounts)
          .set({ isKid: 1, memberId: args.memberId ?? null })
          .where(eq(schema.accounts.id, args.id));
      } else {
        await db
          .update(schema.accounts)
          .set({ isKid: 0, memberId: null })
          .where(eq(schema.accounts.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  leaveHousehold: defineAction({
    description:
      "Lets any member remove their OWN login from the hub — no owner needed, and the caller can only ever remove themself (the action takes no account id). Only the login is removed — the household's hub and everything in it (bills, chores, meals, events) stay exactly as they are. The last login and the last owner login cannot leave, so the hub always keeps a way in and an owner.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx): Promise<z.infer<typeof okResponse>> {
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const db = ctx.db<typeof schema>();
      const all = await db
        .select({ id: schema.accounts.id, role: schema.accounts.role })
        .from(schema.accounts)
        .where(eq(schema.accounts.householdId, hid(ctx)));
      const me = all.find((a) => a.id === ctx.accountId);
      if (!me) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      if (all.length <= 1) {
        throw new Error("This is the only login left — add another person's login before leaving, so the hub always has a way in.");
      }
      if (me.role === "owner" && all.filter((a) => a.role === "owner").length <= 1) {
        throw new Error("This is the only owner login left — the hub always needs an owner, so make another login an owner before leaving.");
      }
      // A removed login's sessions stop working immediately, and its
      // Google Calendar connection + imported events go with it — the
      // tokens belong to that login alone.
      await db.delete(schema.sessions).where(eq(schema.sessions.accountId, me.id));
      await db.delete(schema.googleCalendarEvents).where(eq(schema.googleCalendarEvents.accountId, me.id));
      await db.delete(schema.googleCalendarConnections).where(eq(schema.googleCalendarConnections.accountId, me.id));
      await db.delete(schema.googleCalendarOauthStates).where(eq(schema.googleCalendarOauthStates.accountId, me.id));
      await deletePasskeysForAccount(db, me.id);
      await db
        .delete(schema.accounts)
        .where(and(eq(schema.accounts.id, me.id), eq(schema.accounts.householdId, hid(ctx))));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteHousehold: defineAction({
    description:
      "Deletes the caller's entire household — every bill, chore, meal, list, event, vehicle, budget record, setting, invite, and login in the hub, plus the household itself. Only the person who CREATED the hub may do this. A caller can only ever delete their own household (the one their session belongs to), never another household. Deleting household 1 also removes the global tip jar link and contact email that every hub shows.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx): Promise<z.infer<typeof okResponse>> {
      const householdId = hid(ctx);
      const db = ctx.db<typeof schema>();
      // Sessions belong to accounts, so collect the household's account
      // ids first — sessions have no household column of their own.
      const accountRows = await db
        .select({ id: schema.accounts.id })
        .from(schema.accounts)
        .where(eq(schema.accounts.householdId, householdId));
      // Creator-only gate: the caller's account id must be the household's
      // recorded creator, with fallback to any remaining owner when no
      // creator was recorded or the creator is gone (see requireHubCreator).
      await requireHubCreator(ctx, "Only the hub creator can delete this hub.");
      // One transaction (supported by the drizzle/libsql client, including
      // the HTTP client production uses), so the hub is either fully
      // deleted or fully kept — never half-gone. Child rows first, then
      // the household itself; the schema has no foreign keys, so the
      // order is for tidiness, not constraints.
      await db.transaction(async (tx) => {
        for (const a of accountRows) {
          await tx.delete(schema.sessions).where(eq(schema.sessions.accountId, a.id));
          await tx.delete(schema.googleCalendarEvents).where(eq(schema.googleCalendarEvents.accountId, a.id));
          await tx.delete(schema.googleCalendarConnections).where(eq(schema.googleCalendarConnections.accountId, a.id));
          await tx.delete(schema.googleCalendarOauthStates).where(eq(schema.googleCalendarOauthStates.accountId, a.id));
          await deletePasskeysForAccount(tx, a.id);
        }
        await tx.delete(schema.familyMembers).where(eq(schema.familyMembers.householdId, householdId));
        // Attendee rows have no household column of their own — clear
        // the ones on this hub's events before the events go.
        const householdEventRows = await tx
          .select({ id: schema.events.id })
          .from(schema.events)
          .where(eq(schema.events.householdId, householdId));
        for (const ev of householdEventRows) {
          await tx.delete(schema.eventAttendees).where(eq(schema.eventAttendees.eventId, ev.id));
        }
        await tx.delete(schema.events).where(eq(schema.events.householdId, householdId));
        await tx.delete(schema.mealPlans).where(eq(schema.mealPlans.householdId, householdId));
        await tx.delete(schema.chores).where(eq(schema.chores.householdId, householdId));
        await tx.delete(schema.listItems).where(eq(schema.listItems.householdId, householdId));
        await tx.delete(schema.listCategories).where(eq(schema.listCategories.householdId, householdId));
        await tx.delete(schema.lists).where(eq(schema.lists.householdId, householdId));
        await tx.delete(schema.expenses).where(eq(schema.expenses.householdId, householdId));
        await tx.delete(schema.categoryCaps).where(eq(schema.categoryCaps.householdId, householdId));
        await tx.delete(schema.billPayments).where(eq(schema.billPayments.householdId, householdId));
        await tx.delete(schema.billSharePayments).where(eq(schema.billSharePayments.householdId, householdId));
        // Split rows have no household column of their own — clear
        // the ones on this hub's bills before the bills go.
        const householdBillRows = await tx
          .select({ id: schema.bills.id })
          .from(schema.bills)
          .where(eq(schema.bills.householdId, householdId));
        for (const b of householdBillRows) {
          await tx.delete(schema.billSplits).where(eq(schema.billSplits.billId, b.id));
        }
        await tx.delete(schema.bills).where(eq(schema.bills.householdId, householdId));
        await tx.delete(schema.reminderDismissals).where(eq(schema.reminderDismissals.householdId, householdId));
        await tx.delete(schema.reminders).where(eq(schema.reminders.householdId, householdId));
        await tx.delete(schema.autoTasks).where(eq(schema.autoTasks.householdId, householdId));
        await tx.delete(schema.vehicles).where(eq(schema.vehicles.householdId, householdId));
        await tx.delete(schema.settings).where(eq(schema.settings.householdId, householdId));
        await tx.delete(schema.invites).where(eq(schema.invites.householdId, householdId));
        await tx.delete(schema.accounts).where(eq(schema.accounts.householdId, householdId));
        await tx.delete(schema.households).where(eq(schema.households.id, householdId));
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addReminder: defineAction({
    description:
      "Adds a reminder to a dated item (event, chore, bill, or meal), firing offsetMinutes before it is due. Each item can have at most 3 reminders and cannot repeat the same offset.",
    request: z.object({
      itemType: z.enum(["event", "chore", "bill", "meal"]),
      itemKey: z.string().trim().min(1).max(40),
      offsetMinutes: z.number().int().min(0).max(40320),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.reminders)
        .where(
          and(eq(schema.reminders.householdId, hid(ctx)), eq(schema.reminders.itemType, args.itemType), eq(schema.reminders.itemKey, args.itemKey)),
        );
      if (existing.length >= 3) {
        throw new Error("This item already has 3 reminders — the maximum. Remove one to add another.");
      }
      if (existing.some((r) => r.offsetMinutes === args.offsetMinutes)) {
        throw new Error("This item already has a reminder at that time.");
      }
      const rows = await db
        .insert(schema.reminders)
        .values({ householdId: hid(ctx), itemType: args.itemType, itemKey: args.itemKey, offsetMinutes: args.offsetMinutes })
        .returning({ id: schema.reminders.id });
      const row = rows[0];
      if (!row) throw new Error("addReminder: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteReminder: defineAction({
    description: "Removes one reminder from an item, along with its dismissals.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.reminderDismissals).where(and(eq(schema.reminderDismissals.householdId, hid(ctx)), eq(schema.reminderDismissals.reminderId, args.id)));
      await db.delete(schema.reminders).where(and(eq(schema.reminders.householdId, hid(ctx)), eq(schema.reminders.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  dismissReminder: defineAction({
    description:
      "Dismisses one firing of a reminder for one occurrence (occurrenceKey: due date for events/chores, YYYY-MM for bills, date:slot for meals), so it stops showing as due until its next occurrence.",
    request: z.object({
      reminderId: z.number().int().positive(),
      occurrenceKey: z.string().trim().min(1).max(40),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.reminderDismissals)
        .where(
          and(eq(schema.reminderDismissals.householdId, hid(ctx)), 
            eq(schema.reminderDismissals.reminderId, args.reminderId),
            eq(schema.reminderDismissals.occurrenceKey, args.occurrenceKey),
          ),
        );
      if (!existing[0]) {
        await db
          .insert(schema.reminderDismissals)
          .values({ householdId: hid(ctx), reminderId: args.reminderId, occurrenceKey: args.occurrenceKey });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setWeatherLocation: defineAction({
    description:
      "Saves the household location used for weather at the top of the Home Hub. Accepts a typed place (city, state or ZIP) or a 'lat, lon' coordinate string from automatic device detection.",
    request: z.object({ location: z.string().trim().min(1).max(120) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.settings)
        .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "weather_location")));
      if (existing[0]) {
        await db
          .update(schema.settings)
          .set({ value: args.location })
          .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "weather_location")));
      } else {
        await db
          .insert(schema.settings)
          .values({ householdId: hid(ctx), key: "weather_location", value: args.location });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clearWeatherLocation: defineAction({
    description: "Clears the saved weather location so no weather is shown until a new location is set or detected.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "weather_location")));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getWeather: defineAction({
    description:
      "Returns today's weather only (current conditions plus today's outlook/high/low — no multi-day forecast) for the household's saved location (typed place or device coordinates). Returns an empty result with savedLocation null when no location is set, and an error message when the weather source cannot be reached — never invented weather.",
    request: z.object({}),
    response: weatherResponse,
    async handler(ctx): Promise<z.infer<typeof weatherResponse>> {
      const empty: z.infer<typeof weatherResponse> = {
        savedLocation: null,
        location: null,
        summary: null,
        temperature: null,
        unit: "°F",
        description: null,
        feelsLike: null,
        high: null,
        low: null,
        humidityPercent: null,
        precipitationChance: null,
        wind: null,
        forecast: [],
        alerts: [],
        sources: [],
        error: null,
      };
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.settings)
        .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "weather_location")));
      const saved = rows[0]?.value?.trim() ?? "";
      if (!saved) return empty;
      // Coordinate string from automatic detection, e.g. "38.8977, -77.0365"
      const coordMatch = saved.match(/^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
      const lat = coordMatch ? Number(coordMatch[1]) : NaN;
      const lon = coordMatch ? Number(coordMatch[2]) : NaN;
      const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
      // Automatic detection saves coordinates; resolve them to a place name
      // first (free reverse-geocode, no key) because the weather source
      // returns much richer structured data for a named place than for a
      // raw coordinate query.
      let queryPlace = saved;
      if (hasCoords) {
        try {
          const geoRes = await fetch(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
          );
          if (geoRes.ok) {
            const geo = (await geoRes.json()) as {
              city?: string;
              locality?: string;
              principalSubdivision?: string;
              countryName?: string;
            };
            const place = geo.city || geo.locality || "";
            if (place) {
              queryPlace = geo.principalSubdivision
                ? `${place}, ${geo.principalSubdivision}`
                : geo.countryName
                  ? `${place}, ${geo.countryName}`
                  : place;
            }
          }
        } catch {
          /* fall through with the coordinate string as the query */
        }
      }
      try {
        const result = await ctx.tool.weather(
          `weather in ${queryPlace}`,
          hasCoords ? { location: { lat, lon } } : undefined,
        );
        const c = result.content;
        if (hasCoords && c.conditions?.temperature == null && queryPlace !== saved) {
          // Named-place lookup came back empty; retry with the raw coordinates.
          const retry = await ctx.tool.weather(saved, { location: { lat, lon } });
          if (retry.content.conditions?.temperature != null) {
            const rc = retry.content;
            return {
              savedLocation: saved,
              location: rc.location ?? queryPlace,
              summary: rc.summary ?? null,
              temperature: rc.conditions?.temperature ?? null,
              unit: rc.conditions?.unit ?? "°F",
              description: rc.conditions?.description ?? null,
              feelsLike: rc.conditions?.feels_like ?? null,
              high: rc.conditions?.high ?? null,
              low: rc.conditions?.low ?? null,
              humidityPercent: rc.conditions?.humidity_percent ?? null,
              precipitationChance: rc.conditions?.precipitation_chance ?? null,
              wind: rc.conditions?.wind ?? null,
              forecast: (rc.forecast_days ?? []).slice(0, 1).map((d) => ({
                date: d.date ?? null,
                summary: d.summary ?? null,
                high: d.high ?? null,
                low: d.low ?? null,
                precipitationChance: d.precipitation_chance ?? null,
              })),
              alerts: rc.alerts ?? [],
              sources: (rc.sources ?? []).map((s) => ({ title: s.title, url: s.url })),
              error: null,
            };
          }
        }
        const cond = c.conditions;
        // Nothing usable at all (no current temperature and no forecast
        // high/summary) is not weather — say so instead of rendering a
        // card with a dash and a made-up summary.
        const hasUsable =
          cond?.temperature != null ||
          (c.forecast_days ?? []).some((d) => d.high != null || d.summary != null);
        if (!hasUsable) {
          return {
            ...empty,
            savedLocation: saved,
            location: queryPlace,
            error: `No weather data found for "${queryPlace}". Try a nearby city name instead.`,
          };
        }
        return {
          savedLocation: saved,
          location: c.location && c.location !== "Unknown" ? c.location : queryPlace,
          summary: c.summary ?? null,
          temperature: cond?.temperature ?? null,
          unit: cond?.unit ?? "°F",
          description: cond?.description ?? null,
          feelsLike: cond?.feels_like ?? null,
          high: cond?.high ?? null,
          low: cond?.low ?? null,
          humidityPercent: cond?.humidity_percent ?? null,
          precipitationChance: cond?.precipitation_chance ?? null,
          wind: cond?.wind ?? null,
          forecast: (c.forecast_days ?? []).slice(0, 1).map((d) => ({
            date: d.date ?? null,
            summary: d.summary ?? null,
            high: d.high ?? null,
            low: d.low ?? null,
            precipitationChance: d.precipitation_chance ?? null,
          })),
          alerts: c.alerts ?? [],
          sources: (c.sources ?? []).map((s) => ({ title: s.title, url: s.url })),
          error: null,
        };
      } catch (e) {
        // fetchWeather throws a user-facing message for known weather
        // failures (e.g. the weather service being unreachable) — show
        // that instead of the generic line.
        return {
          ...empty,
          savedLocation: saved,
          location: saved,
          error:
            e instanceof Error && e.message
              ? e.message
              : "Weather couldn't be loaded right now. Check the location or try Refresh.",
        };
      }
    },
  }),

  /* ------------------------- Stocks ------------------------- */
  /* Up to 5 watched tickers per account (each person watches their own
     stocks), plus up to 3 price reminders per account in total — the
     same cap as every other reminder in the hub. Alerts fire once
     through the push sweep (see server/src/push.ts) and are then marked
     fired. */

  addStockSymbol: defineAction({
    description:
      "Adds one ticker to the calling account's watchlist (up to 5 stocks). The ticker is verified against the live quote source first, so a mistyped or unknown ticker is rejected with an honest error instead of saving a stock that can never show a price. Watching a ticker twice, or a 6th ticker, is rejected.",
    request: z.object({ symbol: z.string().trim().min(1).max(12) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const symbol = normalizeSymbol(args.symbol);
      if (!symbol) {
        throw new Error("That doesn't look like a stock ticker — use letters, like AAPL.");
      }
      // Verify the ticker exists before saving it.
      await fetchQuote(symbol);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.stockPicks)
        .where(eq(schema.stockPicks.accountId, ctx.accountId));
      if (existing.some((p) => p.symbol === symbol)) {
        throw new Error(`You're already watching ${symbol}.`);
      }
      if (existing.length >= MAX_WATCHED_STOCKS) {
        throw new Error(
          `You can watch up to ${MAX_WATCHED_STOCKS} stocks — remove one to add another.`,
        );
      }
      await db.insert(schema.stockPicks).values({ accountId: ctx.accountId, symbol, updatedAt: new Date() });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  removeStockSymbol: defineAction({
    description:
      "Removes one ticker from the calling account's watchlist (and its not-yet-fired price reminders), so the stock card stops showing it.",
    request: z.object({ symbol: z.string().trim().min(1).max(12) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const symbol = normalizeSymbol(args.symbol);
      if (!symbol) {
        throw new Error("That doesn't look like a stock ticker — use letters, like AAPL.");
      }
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.stockPicks)
        .where(
          and(
            eq(schema.stockPicks.accountId, ctx.accountId),
            eq(schema.stockPicks.symbol, symbol),
          ),
        );
      // Reminders for a stock no longer watched no longer apply — drop
      // the ones that haven't fired yet.
      await db
        .delete(schema.stockAlerts)
        .where(
          and(
            eq(schema.stockAlerts.accountId, ctx.accountId),
            eq(schema.stockAlerts.symbol, symbol),
            eq(schema.stockAlerts.fired, 0),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addStockAlert: defineAction({
    description:
      "Adds a price reminder for one of the calling account's watched stocks: push a notification once when the price reaches the target (at or above it, or at or below it). Max 3 unfired price reminders per account in total — the same cap as every other reminder in the hub.",
    request: z.object({
      symbol: z.string().trim().min(1).max(12),
      targetPrice: z.number().positive().max(1_000_000),
      direction: z.enum(["above", "below"]),
    }),
    response: idResponse,
    async handler(ctx, args): Promise<z.infer<typeof idResponse>> {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const symbol = normalizeSymbol(args.symbol);
      if (!symbol) {
        throw new Error("That doesn't look like a stock ticker — use letters, like AAPL.");
      }
      const db = ctx.db<typeof schema>();
      const pickRows = await db
        .select()
        .from(schema.stockPicks)
        .where(
          and(
            eq(schema.stockPicks.accountId, ctx.accountId),
            eq(schema.stockPicks.symbol, symbol),
          ),
        );
      if (!pickRows[0]) {
        throw new Error(`Watch ${symbol} first, then add a price reminder for it.`);
      }
      const unfired = await db
        .select({ id: schema.stockAlerts.id })
        .from(schema.stockAlerts)
        .where(
          and(
            eq(schema.stockAlerts.accountId, ctx.accountId),
            eq(schema.stockAlerts.fired, 0),
          ),
        );
      if (unfired.length >= 3) {
        throw new Error("You already have 3 price reminders — remove one to add another.");
      }
      const rows = await db
        .insert(schema.stockAlerts)
        .values({
          accountId: ctx.accountId,
          symbol,
          targetPriceCents: priceToCents(args.targetPrice),
          direction: args.direction,
          fired: 0,
          createdAt: new Date(),
        })
        .returning({ id: schema.stockAlerts.id });
      const row = rows[0];
      if (!row) throw new Error("That price reminder couldn't be saved. Try again.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  removeStockAlert: defineAction({
    description: "Removes one of the calling account's stock price reminders.",
    request: z.object({ id: z.number().int() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      if (ctx.accountId == null) {
        throw new Error("Please sign in again — your session expired or wasn't recognised.");
      }
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.stockAlerts)
        .where(
          and(
            eq(schema.stockAlerts.accountId, ctx.accountId),
            eq(schema.stockAlerts.id, args.id),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addMember: defineAction({
    description: "Adds a family member with a display name and color.",
    request: z.object({ name: z.string().trim().min(1).max(40), color: colorStr }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .insert(schema.familyMembers)
        .values({ householdId: hid(ctx), name: args.name, color: args.color })
        .returning({ id: schema.familyMembers.id });
      const row = rows[0];
      if (!row) throw new Error("addMember: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateMember: defineAction({
    description: "Renames a family member or changes their color.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(40),
      color: colorStr,
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.familyMembers)
        .set({ name: args.name, color: args.color })
        .where(and(eq(schema.familyMembers.householdId, hid(ctx)), eq(schema.familyMembers.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteMember: defineAction({
    description: "Removes a family member from the household.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      // The member's events lose that attendee — an event with nobody
      // left checked falls back to the household color. Their bill
      // splits go too — a bill that had splits now splits the rest
      // among its remaining rows (a member with no row pays 0%).
      await db.delete(schema.eventAttendees).where(eq(schema.eventAttendees.memberId, args.id));
      await db.delete(schema.billSplits).where(eq(schema.billSplits.memberId, args.id));
      // A Kid login linked to this member becomes unlinked — the kid
      // stays a kid but sees the empty state until a parent links
      // them to someone else, instead of a dangling member id.
      await db
        .update(schema.accounts)
        .set({ memberId: null })
        .where(eq(schema.accounts.memberId, args.id));
      await db.delete(schema.familyMembers).where(and(eq(schema.familyMembers.householdId, hid(ctx)), eq(schema.familyMembers.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addEvent: defineAction({
    description: "Adds a calendar event on a date, optionally all day, with checkboxes for who is attending (nobody checked means the whole household). The color comes from the attendees — it is never picked per event.",
    request: z.object({
      title: z.string().trim().min(1).max(120),
      date: futureDateStr,
      time: timeStr.nullable(),
      /** Optional end time (HH:MM, same day, after time). */
      endTime: timeStr.nullable().default(null),
      allDay: z.boolean().default(false),
      attendeeIds: z.array(z.number().int().positive()).max(50).default([]),
      notes: z.string().trim().max(300).default(""),
      /** Repeat rule: none | daily | weekly | biweekly | monthly | yearly. */
      repeatPattern: z.enum(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]).default("none"),
      /** Last date the rule repeats on (YYYY-MM-DD), or null for forever. */
      repeatUntil: dateStr.nullable().default(null),
    }),
    response: idWithGoogleSyncResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (!args.allDay && !args.time) {
        throw new Error("Pick a time, or mark the event all day.");
      }
      if (!args.allDay && args.endTime && args.time && args.endTime <= args.time) {
        throw new Error("The end time has to be after the start time.");
      }
      if (args.repeatPattern !== "none" && args.repeatUntil && args.repeatUntil < args.date) {
        throw new Error("The repeat end date can't be before the event date.");
      }
      const legacy = await eventAttendeeLegacy(ctx, args.attendeeIds);
      const time = args.allDay ? null : args.time;
      const endTime = args.allDay ? null : args.endTime;
      const repeatUntil = args.repeatPattern === "none" ? null : args.repeatUntil;
      const rows = await db
        .insert(schema.events)
        .values({
          householdId: hid(ctx),
          title: args.title,
          date: args.date,
          time,
          endTime,
          allDay: args.allDay ? 1 : 0,
          color: legacy.color,
          memberId: legacy.memberId,
          notes: args.notes,
          repeatPattern: args.repeatPattern,
          repeatUntil,
        })
        .returning({ id: schema.events.id });
      const row = rows[0];
      if (!row) throw new Error("addEvent: insert returned no rows");
      await saveEventAttendees(ctx, row.id, args.attendeeIds);
      ctx.invalidateQueries();
      // Mirror to the caller's Google calendar, best effort — a failed
      // mirror never loses the hub event; the warning rides back in the
      // response and is recorded on the connection for Settings.
      let googleSyncError: string | null = null;
      if (ctx.accountId != null) {
        const mirrored = await googleCal.mirrorHubEvent(db, ctx.accountId, {
          id: row.id,
          title: args.title,
          date: args.date,
          time,
          endTime,
          allDay: args.allDay,
          notes: args.notes,
          googleEventId: null,
          repeatPattern: args.repeatPattern,
          repeatUntil,
        }, "create");
        googleSyncError = mirrored?.error ?? null;
      }
      await notifyHouseholdOfAdd(ctx, {
        kind: "event",
        itemId: row.id,
        title: args.title,
        date: args.date,
        time,
        allDay: args.allDay,
      });
      await recordHubActivity(ctx, { verb: "added", itemType: "event", itemTitle: args.title, itemId: row.id, itemDate: args.date });
      return { id: row.id, googleSyncError };
    },
  }),

  updateEvent: defineAction({
    description: "Edits an existing calendar event. When the event repeats, this edits the whole series — the rule is stored once on its start date.",
    request: z.object({
      id: z.number().int().positive(),
      title: z.string().trim().min(1).max(120),
      date: futureDateStr,
      time: timeStr.nullable(),
      /** Optional end time (HH:MM, same day, after time). */
      endTime: timeStr.nullable().default(null),
      allDay: z.boolean().default(false),
      attendeeIds: z.array(z.number().int().positive()).max(50).default([]),
      notes: z.string().trim().max(300).default(""),
      repeatPattern: z.enum(["none", "daily", "weekly", "biweekly", "monthly", "yearly"]).default("none"),
      repeatUntil: dateStr.nullable().default(null),
    }),
    response: okWithGoogleSyncResponse,
    async handler(ctx, args): Promise<z.infer<typeof okWithGoogleSyncResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (!args.allDay && !args.time) {
        throw new Error("Pick a time, or mark the event all day.");
      }
      if (!args.allDay && args.endTime && args.time && args.endTime <= args.time) {
        throw new Error("The end time has to be after the start time.");
      }
      if (args.repeatPattern !== "none" && args.repeatUntil && args.repeatUntil < args.date) {
        throw new Error("The repeat end date can't be before the event date.");
      }
      const legacy = await eventAttendeeLegacy(ctx, args.attendeeIds);
      const time = args.allDay ? null : args.time;
      const endTime = args.allDay ? null : args.endTime;
      const repeatUntil = args.repeatPattern === "none" ? null : args.repeatUntil;
      const existing = await db
        .select()
        .from(schema.events)
        .where(and(eq(schema.events.householdId, hid(ctx)), eq(schema.events.id, args.id)));
      await db
        .update(schema.events)
        .set({
          title: args.title,
          date: args.date,
          time,
          endTime,
          allDay: args.allDay ? 1 : 0,
          color: legacy.color,
          memberId: legacy.memberId,
          notes: args.notes,
          repeatPattern: args.repeatPattern,
          repeatUntil,
        })
        .where(and(eq(schema.events.householdId, hid(ctx)), eq(schema.events.id, args.id)));
      await saveEventAttendees(ctx, args.id, args.attendeeIds);
      ctx.invalidateQueries();
      let googleSyncError: string | null = null;
      const old = existing[0];
      if (ctx.accountId != null && old) {
        const mirrored = await googleCal.mirrorHubEvent(db, ctx.accountId, {
          id: old.id,
          title: args.title,
          date: args.date,
          time,
          endTime,
          allDay: args.allDay,
          notes: args.notes,
          googleEventId: old.googleEventId ?? null,
          repeatPattern: args.repeatPattern,
          repeatUntil,
        }, "update");
        googleSyncError = mirrored?.error ?? null;
      }
      await recordHubActivity(ctx, { verb: "edited", itemType: "event", itemTitle: args.title, itemId: args.id, itemDate: args.date });
      return { ok: true, googleSyncError };
    },
  }),

  deleteEvent: defineAction({
    description: "Deletes a calendar event.",
    request: z.object({ id: z.number().int().positive() }),
    response: okWithGoogleSyncResponse,
    async handler(ctx, args): Promise<z.infer<typeof okWithGoogleSyncResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.events)
        .where(and(eq(schema.events.householdId, hid(ctx)), eq(schema.events.id, args.id)));
      await deleteRemindersFor(ctx, "event", String(args.id));
      await db.delete(schema.eventAttendees).where(eq(schema.eventAttendees.eventId, args.id));
      await db.delete(schema.events).where(and(eq(schema.events.householdId, hid(ctx)), eq(schema.events.id, args.id)));
      ctx.invalidateQueries();
      let googleSyncError: string | null = null;
      const old = existing[0];
      if (ctx.accountId != null && old?.googleEventId) {
        const mirrored = await googleCal.mirrorHubEvent(db, ctx.accountId, {
          id: old.id,
          title: old.title,
          date: old.date,
          time: old.time,
          allDay: old.allDay === 1,
          notes: old.notes,
          googleEventId: old.googleEventId,
        }, "delete");
        googleSyncError = mirrored?.error ?? null;
      }
      if (old) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "event", itemTitle: old.title, itemId: old.id, itemDate: old.date });
      }
      return { ok: true, googleSyncError };
    },
  }),

  setMeal: defineAction({
    description: "Sets the dish for one meal slot (breakfast, lunch, or dinner) on one day.",
    request: z.object({
      date: futureDateStr,
      slot: z.enum(["breakfast", "lunch", "dinner"]),
      dish: z.string().trim().min(1).max(120),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.mealPlans)
        .where(and(eq(schema.mealPlans.householdId, hid(ctx)), eq(schema.mealPlans.date, args.date)));
      const match = existing.find((m) => m.slot === args.slot);
      let newMealId: number | null = null;
      if (match) {
        await db
          .update(schema.mealPlans)
          .set({ dish: args.dish })
          .where(and(eq(schema.mealPlans.householdId, hid(ctx)), eq(schema.mealPlans.id, match.id)));
      } else {
        const inserted = await db
          .insert(schema.mealPlans)
          .values({ householdId: hid(ctx), date: args.date, slot: args.slot, dish: args.dish })
          .returning({ id: schema.mealPlans.id });
        newMealId = inserted[0]?.id ?? null;
      }
      ctx.invalidateQueries();
      await recordHubActivity(ctx, {
        verb: match ? "edited" : "added",
        itemType: "meal",
        itemTitle: args.dish,
        itemId: match ? match.id : newMealId ?? undefined,
        itemDate: args.date,
      });
      return { ok: true };
    },
  }),

  clearMeal: defineAction({
    description: "Clears the dish planned for one meal slot on one day.",
    request: z.object({ date: dateStr, slot: z.enum(["breakfast", "lunch", "dinner"]) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.mealPlans)
        .where(and(eq(schema.mealPlans.householdId, hid(ctx)), eq(schema.mealPlans.date, args.date)));
      const match = existing.find((m) => m.slot === args.slot);
      if (match) {
        await deleteRemindersFor(ctx, "meal", `${args.date}:${args.slot}`);
        await db.delete(schema.mealPlans).where(and(eq(schema.mealPlans.householdId, hid(ctx)), eq(schema.mealPlans.id, match.id)));
      }
      ctx.invalidateQueries();
      if (match) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "meal", itemTitle: match.dish, itemId: match.id, itemDate: args.date });
      }
      return { ok: true };
    },
  }),

  addChore: defineAction({
    description:
      "Adds a chore with a due date, priority, optional assignee, and an optional recurrence (daily, weekly, every 2 weeks, monthly, yearly, by chosen days of the week, or every N days).",
    request: z.object({
      title: z.string().trim().min(1).max(120),
      assigneeMemberId: z.number().int().positive().nullable(),
      dueDate: futureDateStr,
      priority: z.enum(["low", "normal", "high"]).default("normal"),
      recurrence: choreRecurrence.default("none"),
      recurrenceDays: z.string().trim().max(20).nullable().optional(),
      recurrenceIntervalDays: z.number().int().min(2).max(365).nullable().optional(),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.memberId != null) {
        await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      }
      const rec = normaliseRecurrence(args);
      const rows = await db
        .insert(schema.chores)
        .values({
          householdId: hid(ctx),
          title: args.title,
          assigneeMemberId: args.assigneeMemberId,
          dueDate: args.dueDate,
          priority: args.priority,
          recurrence: rec.recurrence,
          recurrenceDays: rec.recurrenceDays,
          recurrenceIntervalDays: rec.recurrenceIntervalDays,
        })
        .returning({ id: schema.chores.id });
      const row = rows[0];
      if (!row) throw new Error("addChore: insert returned no rows");
      ctx.invalidateQueries();
      await notifyHouseholdOfAdd(ctx, {
        kind: "chore",
        itemId: row.id,
        title: args.title,
        dueDate: args.dueDate,
      });
      await recordHubActivity(ctx, { verb: "added", itemType: "chore", itemTitle: args.title, itemId: row.id });
      return { id: row.id };
    },
  }),

  updateChore: defineAction({
    description: "Edits a chore's title, assignee, due date, priority, or recurrence.",
    request: z.object({
      id: z.number().int().positive(),
      title: z.string().trim().min(1).max(120),
      assigneeMemberId: z.number().int().positive().nullable(),
      dueDate: futureDateStr,
      priority: z.enum(["low", "normal", "high"]),
      recurrence: choreRecurrence.default("none"),
      recurrenceDays: z.string().trim().max(20).nullable().optional(),
      recurrenceIntervalDays: z.number().int().min(2).max(365).nullable().optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.memberId != null) {
        await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      }
      const rec = normaliseRecurrence(args);
      await db
        .update(schema.chores)
        .set({
          title: args.title,
          assigneeMemberId: args.assigneeMemberId,
          dueDate: args.dueDate,
          priority: args.priority,
          recurrence: rec.recurrence,
          recurrenceDays: rec.recurrenceDays,
          recurrenceIntervalDays: rec.recurrenceIntervalDays,
        })
        .where(and(eq(schema.chores.householdId, hid(ctx)), eq(schema.chores.id, args.id)));
      ctx.invalidateQueries();
      await recordHubActivity(ctx, { verb: "edited", itemType: "chore", itemTitle: args.title, itemId: args.id });
      return { ok: true };
    },
  }),

  toggleChore: defineAction({
    description:
      "Marks a chore done or not done. Checking off a recurring chore keeps that occurrence in Done and schedules the next open occurrence (next day / week / month, next chosen weekday, or N days later), carrying its reminders over.",
    request: z.object({ id: z.number().int().positive(), done: z.boolean() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.chores).where(and(eq(schema.chores.householdId, hid(ctx)), eq(schema.chores.id, args.id)));
      const chore = rows[0];
      // Kids may only check off their OWN chores — the ones assigned
      // to the family member their login is linked to. A kid calling
      // this directly gets the same refusal as the UI.
      const caller = await callerAccount(ctx);
      if (caller.isKid === 1) {
        if (caller.memberId == null) {
          throw new Error("Ask a parent to link your login to your name in the family first.");
        }
        if (chore && chore.assigneeMemberId !== caller.memberId) {
          throw new Error("Children can only check off their own chores.");
        }
      }
      await db
        .update(schema.chores)
        .set({ done: args.done ? 1 : 0 })
        .where(and(eq(schema.chores.householdId, hid(ctx)), eq(schema.chores.id, args.id)));
      // Recurring: checking this occurrence off schedules the next one.
      if (args.done && chore && chore.done !== 1 && chore.recurrence !== "none") {
        const nextDue = nextRecurringDueKey(
          chore.dueDate,
          chore.recurrence,
          chore.recurrenceDays ?? null,
          chore.recurrenceIntervalDays ?? null,
        );
        const existing = await db.select().from(schema.chores).where(eq(schema.chores.householdId, hid(ctx)));
        const alreadyScheduled = existing.some(
          (c) =>
            c.done === 0 &&
            c.title === chore.title &&
            (c.assigneeMemberId ?? null) === (chore.assigneeMemberId ?? null) &&
            c.recurrence === chore.recurrence &&
            c.dueDate === nextDue,
        );
        if (!alreadyScheduled) {
          const inserted = await db
            .insert(schema.chores)
            .values({
              householdId: hid(ctx),
              title: chore.title,
              assigneeMemberId: chore.assigneeMemberId ?? null,
              dueDate: nextDue,
              priority: chore.priority,
              recurrence: chore.recurrence,
              recurrenceDays: chore.recurrenceDays ?? null,
              recurrenceIntervalDays: chore.recurrenceIntervalDays ?? null,
            })
            .returning({ id: schema.chores.id });
          const newRow = inserted[0];
          if (newRow) {
            // Carry this chore's reminders onto the next occurrence.
            const rems = await db
              .select()
              .from(schema.reminders)
              .where(
                and(eq(schema.reminders.householdId, hid(ctx)), 
                  eq(schema.reminders.itemType, "chore"),
                  eq(schema.reminders.itemKey, String(chore.id)),
                ),
              );
            for (const r of rems) {
              await db.insert(schema.reminders).values({
                householdId: hid(ctx),
                itemType: "chore",
                itemKey: String(newRow.id),
                offsetMinutes: r.offsetMinutes,
              });
            }
          }
        }
      }
      if (args.done && chore && chore.done !== 1) {
        await recordHubActivity(ctx, { verb: "checked off", itemType: "chore", itemTitle: chore.title, itemId: chore.id });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteChore: defineAction({
    description: "Deletes a chore.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.chores).where(and(eq(schema.chores.householdId, hid(ctx)), eq(schema.chores.id, args.id)));
      await deleteRemindersFor(ctx, "chore", String(args.id));
      await db.delete(schema.chores).where(and(eq(schema.chores.householdId, hid(ctx)), eq(schema.chores.id, args.id)));
      ctx.invalidateQueries();
      if (existing[0]) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "chore", itemTitle: existing[0].title, itemId: existing[0].id });
      }
      return { ok: true };
    },
  }),

  addList: defineAction({
    description: "Creates a new household list (for example a shopping list).",
    request: z.object({ name: z.string().trim().min(1).max(60) }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .insert(schema.lists)
        .values({ householdId: hid(ctx), name: args.name })
        .returning({ id: schema.lists.id });
      const row = rows[0];
      if (!row) throw new Error("addList: insert returned no rows");
      ctx.invalidateQueries();
      await recordHubActivity(ctx, { verb: "added", itemType: "list", itemTitle: args.name, itemId: row.id });
      return { id: row.id };
    },
  }),

  deleteList: defineAction({
    description: "Deletes a list and all of its items.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.lists).where(and(eq(schema.lists.householdId, hid(ctx)), eq(schema.lists.id, args.id)));
      await db.delete(schema.listItems).where(and(eq(schema.listItems.householdId, hid(ctx)), eq(schema.listItems.listId, args.id)));
      await db.delete(schema.listCategories).where(and(eq(schema.listCategories.householdId, hid(ctx)), eq(schema.listCategories.listId, args.id)));
      await db.delete(schema.lists).where(and(eq(schema.lists.householdId, hid(ctx)), eq(schema.lists.id, args.id)));
      ctx.invalidateQueries();
      if (existing[0]) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "list", itemTitle: existing[0].name, itemId: existing[0].id });
      }
      return { ok: true };
    },
  }),

  addListItem: defineAction({
    description: "Adds an item to a list, optionally inside one of the list's categories (sections).",
    request: z.object({
      listId: z.number().int().positive(),
      text: z.string().trim().min(1).max(120),
      categoryId: z.number().int().positive().nullable().default(null),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.lists, args.listId, "That list");
      if (args.categoryId != null) {
        await requireRowInHousehold(ctx, schema.listCategories, args.categoryId, "That category");
      }
      const rows = await db
        .insert(schema.listItems)
        .values({ householdId: hid(ctx), listId: args.listId, categoryId: args.categoryId, text: args.text })
        .returning({ id: schema.listItems.id });
      const row = rows[0];
      if (!row) throw new Error("addListItem: insert returned no rows");
      ctx.invalidateQueries();
      await recordHubActivity(ctx, { verb: "added", itemType: "list", itemTitle: args.text, itemId: args.listId });
      return { id: row.id };
    },
  }),

  toggleListItem: defineAction({
    description: "Checks or unchecks a list item.",
    request: z.object({ id: z.number().int().positive(), done: z.boolean() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.listItems)
        .set({ done: args.done ? 1 : 0 })
        .where(and(eq(schema.listItems.householdId, hid(ctx)), eq(schema.listItems.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteListItem: defineAction({
    description: "Removes an item from a list.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.listItems).where(and(eq(schema.listItems.householdId, hid(ctx)), eq(schema.listItems.id, args.id)));
      await db.delete(schema.listItems).where(and(eq(schema.listItems.householdId, hid(ctx)), eq(schema.listItems.id, args.id)));
      ctx.invalidateQueries();
      if (existing[0]) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "list", itemTitle: existing[0].text, itemId: existing[0].listId });
      }
      return { ok: true };
    },
  }),

  addListCategory: defineAction({
    description: "Adds a category (section) to a list, like FOOD or NON FOOD on a grocery list.",
    request: z.object({
      listId: z.number().int().positive(),
      name: z.string().trim().min(1).max(60),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.lists, args.listId, "That list");
      const rows = await db
        .insert(schema.listCategories)
        .values({ householdId: hid(ctx), listId: args.listId, name: args.name })
        .returning({ id: schema.listCategories.id });
      const row = rows[0];
      if (!row) throw new Error("addListCategory: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  renameListCategory: defineAction({
    description: "Renames a list category (section).",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.listCategories)
        .set({ name: args.name })
        .where(and(eq(schema.listCategories.householdId, hid(ctx)), eq(schema.listCategories.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteListCategory: defineAction({
    description: "Removes a list category (section). Its items stay on the list, uncategorized.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.listItems)
        .set({ categoryId: null })
        .where(and(eq(schema.listItems.householdId, hid(ctx)), eq(schema.listItems.categoryId, args.id)));
      await db.delete(schema.listCategories).where(and(eq(schema.listCategories.householdId, hid(ctx)), eq(schema.listCategories.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setListItemCategory: defineAction({
    description: "Moves a list item into a category (section), or out of one with categoryId null.",
    request: z.object({
      id: z.number().int().positive(),
      categoryId: z.number().int().positive().nullable(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.categoryId != null) {
        await requireRowInHousehold(ctx, schema.listCategories, args.categoryId, "That category");
      }
      await db
        .update(schema.listItems)
        .set({ categoryId: args.categoryId })
        .where(and(eq(schema.listItems.householdId, hid(ctx)), eq(schema.listItems.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addExpense: defineAction({
    description: "Records a household expense against the monthly budget, optionally for one person or split across the household.",
    request: z.object({
      label: z.string().trim().min(1).max(120),
      amountCents: z.number().int().positive().max(100_000_000),
      category: z.string().trim().min(1).max(40).default("General"),
      date: futureDateStr,
      memberId: z.number().int().positive().nullable().default(null),
      shared: z.boolean().default(false),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.memberId != null) {
        await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      }
      const rows = await db
        .insert(schema.expenses)
        .values({
          householdId: hid(ctx),
          label: args.label,
          amountCents: args.amountCents,
          category: args.category,
          date: args.date,
          memberId: args.memberId,
          isShared: args.shared ? 1 : 0,
        })
        .returning({ id: schema.expenses.id });
      const row = rows[0];
      if (!row) throw new Error("addExpense: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateExpense: defineAction({
    description: "Edits a recorded expense, including who it belongs to or whether it is shared.",
    request: z.object({
      id: z.number().int().positive(),
      label: z.string().trim().min(1).max(120),
      amountCents: z.number().int().positive().max(100_000_000),
      category: z.string().trim().min(1).max(40),
      date: futureDateStr,
      memberId: z.number().int().positive().nullable(),
      shared: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.memberId != null) {
        await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      }
      await db
        .update(schema.expenses)
        .set({
          label: args.label,
          amountCents: args.amountCents,
          category: args.category,
          date: args.date,
          memberId: args.memberId,
          isShared: args.shared ? 1 : 0,
        })
        .where(and(eq(schema.expenses.householdId, hid(ctx)), eq(schema.expenses.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteExpense: defineAction({
    description: "Deletes a recorded expense.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.expenses).where(and(eq(schema.expenses.householdId, hid(ctx)), eq(schema.expenses.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setCategoryCap: defineAction({
    description: "Sets the monthly spending cap for one expense category, in cents.",
    request: z.object({
      category: z.string().trim().min(1).max(40),
      capCents: z.number().int().min(0).max(100_000_000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.categoryCaps)
        .where(and(eq(schema.categoryCaps.householdId, hid(ctx)), eq(schema.categoryCaps.category, args.category)));
      if (existing[0]) {
        await db
          .update(schema.categoryCaps)
          .set({ capCents: args.capCents })
          .where(and(eq(schema.categoryCaps.householdId, hid(ctx)), eq(schema.categoryCaps.category, args.category)));
      } else {
        await db
          .insert(schema.categoryCaps)
          .values({ householdId: hid(ctx), category: args.category, capCents: args.capCents });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteCategoryCap: defineAction({
    description: "Removes the monthly cap for one expense category.",
    request: z.object({ category: z.string().trim().min(1).max(40) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.categoryCaps)
        .where(and(eq(schema.categoryCaps.householdId, hid(ctx)), eq(schema.categoryCaps.category, args.category)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addBill: defineAction({
    description: "Adds a recurring bill, personal to one member or shared across the household. The bill only shows up and counts from its starting month (YYYY-MM) onward, repeating at its frequency (monthly, weekly, every 2 weeks, yearly, or every N days) from the due date in that month.",
    request: z.object({
      name: z.string().trim().min(1).max(120),
      amountCents: z.number().int().positive().max(100_000_000),
      category: z.string().trim().min(1).max(40).default("Bills"),
      memberId: z.number().int().positive().nullable().default(null),
      shared: z.boolean().default(true),
      dueDay: z.number().int().min(1).max(31),
      reminderTime: timeStr.nullable().default(null),
      startMonth: futureMonthStr.nullable().default(null),
      frequency: billFrequencyInput.default("monthly"),
      frequencyDays: z.number().int().min(1).max(365).nullable().default(null),
      // Per-bill split for shared bills; empty means split equally.
      splits: billSplitInput.default([]),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.memberId != null) {
        await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      }
      await validateBillSplits(ctx, args.shared, args.splits);
      if (args.frequency === "every_x_days" && args.frequencyDays == null) {
        throw new Error("Pick how many days between bills.");
      }
      const rows = await db
        .insert(schema.bills)
        .values({
          householdId: hid(ctx),
          name: args.name,
          amountCents: args.amountCents,
          category: args.category,
          memberId: args.memberId,
          isShared: args.shared ? 1 : 0,
          dueDay: args.dueDay,
          reminderTime: args.reminderTime,
          startMonth: args.startMonth,
          frequency: args.frequency,
          frequencyDays: args.frequency === "every_x_days" ? args.frequencyDays : null,
        })
        .returning({ id: schema.bills.id });
      const row = rows[0];
      if (!row) throw new Error("addBill: insert returned no rows");
      if (args.shared) await saveBillSplits(ctx, row.id, args.splits);
      ctx.invalidateQueries();
      await notifyHouseholdOfAdd(ctx, {
        kind: "bill",
        itemId: row.id,
        title: args.name,
        amountCents: args.amountCents,
        dueDay: args.dueDay,
        startMonth: args.startMonth,
      });
      await recordHubActivity(ctx, { verb: "added", itemType: "bill", itemTitle: args.name, itemId: row.id });
      return { id: row.id };
    },
  }),

  updateBill: defineAction({
    description: "Edits a recurring bill, including its starting month (YYYY-MM) and frequency; it only shows up and counts from that month onward, repeating at its frequency from the due date in that month.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(120),
      amountCents: z.number().int().positive().max(100_000_000),
      category: z.string().trim().min(1).max(40),
      memberId: z.number().int().positive().nullable(),
      shared: z.boolean(),
      dueDay: z.number().int().min(1).max(31),
      reminderTime: timeStr.nullable(),
      startMonth: monthStr.nullable(),
      frequency: billFrequencyInput.default("monthly"),
      frequencyDays: z.number().int().min(1).max(365).nullable().default(null),
      // Optional so an older client that doesn't send splits never wipes
      // them: only replace the splits when the field is present. Empty
      // means split equally.
      splits: billSplitInput.optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      if (args.memberId != null) {
        await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      }
      if (args.splits !== undefined) {
        await validateBillSplits(ctx, args.shared, args.splits);
      }
      if (args.frequency === "every_x_days" && args.frequencyDays == null) {
        throw new Error("Pick how many days between bills.");
      }
      // Past months aren't allowed for a new starting month, but a bill
      // that already started keeps its original starting month when other
      // fields are edited.
      if (args.startMonth && args.startMonth < todayKeyServer().slice(0, 7)) {
        const existing = await db
          .select()
          .from(schema.bills)
          .where(and(eq(schema.bills.householdId, hid(ctx)), eq(schema.bills.id, args.id)));
        const bill = existing[0];
        const originalStart = bill
          ? (bill.startMonth ??
            `${bill.createdAt.getFullYear()}-${String(bill.createdAt.getMonth() + 1).padStart(2, "0")}`)
          : null;
        if (!bill || args.startMonth !== originalStart) {
          throw new Error(
            "Starting month must be this month or in the future — past months are not allowed.",
          );
        }
      }
      await db
        .update(schema.bills)
        .set({
          name: args.name,
          amountCents: args.amountCents,
          category: args.category,
          memberId: args.memberId,
          isShared: args.shared ? 1 : 0,
          dueDay: args.dueDay,
          reminderTime: args.reminderTime,
          startMonth: args.startMonth,
          frequency: args.frequency,
          frequencyDays: args.frequency === "every_x_days" ? args.frequencyDays : null,
        })
        .where(and(eq(schema.bills.householdId, hid(ctx)), eq(schema.bills.id, args.id)));
      // Replace the splits when the client sent them; flipping to
      // personal drops them, and an empty list means split equally.
      // Only touch the splits when the bill belongs to this household.
      if (args.splits !== undefined) {
        const owned = await db
          .select({ id: schema.bills.id })
          .from(schema.bills)
          .where(and(eq(schema.bills.householdId, hid(ctx)), eq(schema.bills.id, args.id)));
        if (owned[0]) {
          await saveBillSplits(ctx, args.id, args.shared ? args.splits : []);
        }
      }
      ctx.invalidateQueries();
      await recordHubActivity(ctx, { verb: "edited", itemType: "bill", itemTitle: args.name, itemId: args.id });
      return { ok: true };
    },
  }),

  deleteBill: defineAction({
    description: "Deletes a recurring monthly bill.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.bills).where(and(eq(schema.bills.householdId, hid(ctx)), eq(schema.bills.id, args.id)));
      await deleteRemindersFor(ctx, "bill", String(args.id));
      await db.delete(schema.billPayments).where(and(eq(schema.billPayments.householdId, hid(ctx)), eq(schema.billPayments.billId, args.id)));
      await db.delete(schema.billSharePayments).where(eq(schema.billSharePayments.billId, args.id));
      await db.delete(schema.billSplits).where(eq(schema.billSplits.billId, args.id));
      await db.delete(schema.bills).where(and(eq(schema.bills.householdId, hid(ctx)), eq(schema.bills.id, args.id)));
      ctx.invalidateQueries();
      if (existing[0]) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "bill", itemTitle: existing[0].name, itemId: existing[0].id });
      }
      return { ok: true };
    },
  }),

  markBillPaid: defineAction({
    description:
      "Marks one occurrence of a recurring bill as paid (dueKey is YYYY-MM-DD of the occurrence). A paid occurrence moves to the date it was paid on the Hub and Calendar, without its payer bar; marking it unpaid again puts it back on its original due date, tinted with its bar. Paying one occurrence never pays another.",
    request: z.object({
      billId: z.number().int().positive(),
      dueKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dueKey must be YYYY-MM-DD"),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.bills, args.billId, "That bill");
      const monthKey = args.dueKey.slice(0, 7);
      // Already paid for this occurrence — by its own row, or by a legacy
      // row (no due_key) for the same month.
      const existing = await db
        .select()
        .from(schema.billPayments)
        .where(
          and(eq(schema.billPayments.householdId, hid(ctx)),
            eq(schema.billPayments.billId, args.billId),
            or(
              eq(schema.billPayments.dueKey, args.dueKey),
              and(eq(schema.billPayments.monthKey, monthKey), isNull(schema.billPayments.dueKey)),
            ),
          ),
        );
      if (!existing[0]) {
        await db
          .insert(schema.billPayments)
          .values({ householdId: hid(ctx), billId: args.billId, monthKey, dueKey: args.dueKey });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markBillUnpaid: defineAction({
    description:
      "Undoes a paid mark for one occurrence of a recurring bill (dueKey is YYYY-MM-DD of the occurrence), so it shows as due or overdue again on its original due date, tinted with its payer bar.",
    request: z.object({
      billId: z.number().int().positive(),
      dueKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dueKey must be YYYY-MM-DD"),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.bills, args.billId, "That bill");
      const monthKey = args.dueKey.slice(0, 7);
      await db
        .delete(schema.billPayments)
        .where(
          and(eq(schema.billPayments.householdId, hid(ctx)),
            eq(schema.billPayments.billId, args.billId),
            or(
              eq(schema.billPayments.dueKey, args.dueKey),
              and(eq(schema.billPayments.monthKey, monthKey), isNull(schema.billPayments.dueKey)),
            ),
          ),
        );
      // Marking the whole occurrence unpaid puts every share back to
      // owed too, so the calendar amount goes back to the full bill.
      await db
        .delete(schema.billSharePayments)
        .where(
          and(eq(schema.billSharePayments.householdId, hid(ctx)),
            eq(schema.billSharePayments.billId, args.billId),
            or(
              eq(schema.billSharePayments.dueKey, args.dueKey),
              and(eq(schema.billSharePayments.monthKey, monthKey), isNull(schema.billSharePayments.dueKey)),
            ),
          ),
        );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markBillSharePaid: defineAction({
    description:
      "Marks one member's share of one occurrence of a shared bill as paid (dueKey is YYYY-MM-DD of the occurrence). The calendar amount for the occurrence drops by that share. When every share with an amount above 0 is paid, the whole occurrence is recorded paid, so the bill moves to its paid date like any other paid bill.",
    request: z.object({
      billId: z.number().int().positive(),
      dueKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dueKey must be YYYY-MM-DD"),
      memberId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.bills, args.billId, "That bill");
      await requireRowInHousehold(ctx, schema.familyMembers, args.memberId, "That family member");
      const monthKey = args.dueKey.slice(0, 7);
      const shareWhere = and(
        eq(schema.billSharePayments.householdId, hid(ctx)),
        eq(schema.billSharePayments.billId, args.billId),
        or(
          eq(schema.billSharePayments.dueKey, args.dueKey),
          and(eq(schema.billSharePayments.monthKey, monthKey), isNull(schema.billSharePayments.dueKey)),
        ),
      );
      const existing = await db
        .select()
        .from(schema.billSharePayments)
        .where(and(shareWhere, eq(schema.billSharePayments.memberId, args.memberId)));
      if (!existing[0]) {
        await db
          .insert(schema.billSharePayments)
          .values({ householdId: hid(ctx), billId: args.billId, monthKey, dueKey: args.dueKey, memberId: args.memberId });
      }
      // Every share paid means the whole occurrence is paid — record it
      // so the bill moves to its paid date and stops counting anywhere.
      const shares = await billSharePercents(ctx, args.billId);
      const paidRows = await db.select().from(schema.billSharePayments).where(shareWhere);
      const paidMemberIds = new Set(paidRows.map((r) => r.memberId));
      if (shares.length > 0 && shares.every((s) => paidMemberIds.has(s.memberId))) {
        const wholePaid = await db
          .select()
          .from(schema.billPayments)
          .where(
            and(eq(schema.billPayments.householdId, hid(ctx)),
              eq(schema.billPayments.billId, args.billId),
              or(
                eq(schema.billPayments.dueKey, args.dueKey),
                and(eq(schema.billPayments.monthKey, monthKey), isNull(schema.billPayments.dueKey)),
              ),
            ),
          );
        if (!wholePaid[0]) {
          await db
            .insert(schema.billPayments)
            .values({ householdId: hid(ctx), billId: args.billId, monthKey, dueKey: args.dueKey });
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markBillShareUnpaid: defineAction({
    description:
      "Undoes one member's paid share of one bill occurrence, so the share shows as owed again and the calendar amount goes back up. The whole occurrence stops counting as paid too, so it moves back to its due date.",
    request: z.object({
      billId: z.number().int().positive(),
      dueKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dueKey must be YYYY-MM-DD"),
      memberId: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.bills, args.billId, "That bill");
      const monthKey = args.dueKey.slice(0, 7);
      const shareWhere = and(
        eq(schema.billSharePayments.householdId, hid(ctx)),
        eq(schema.billSharePayments.billId, args.billId),
        eq(schema.billSharePayments.memberId, args.memberId),
        or(
          eq(schema.billSharePayments.dueKey, args.dueKey),
          and(eq(schema.billSharePayments.monthKey, monthKey), isNull(schema.billSharePayments.dueKey)),
        ),
      );
      // Only touch the whole-bill paid mark when a share was actually
      // paid — un-paying a share that was never paid changes nothing.
      const existing = await db.select().from(schema.billSharePayments).where(shareWhere);
      if (existing[0]) {
        await db.delete(schema.billSharePayments).where(shareWhere);
        // A share is owed again, so the occurrence is not paid in full
        // any more — the paid mark goes with it and the amount goes back up.
        await db
          .delete(schema.billPayments)
          .where(
            and(eq(schema.billPayments.householdId, hid(ctx)),
              eq(schema.billPayments.billId, args.billId),
              or(
                eq(schema.billPayments.dueKey, args.dueKey),
                and(eq(schema.billPayments.monthKey, monthKey), isNull(schema.billPayments.dueKey)),
              ),
            ),
          );
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setMonthlyBudget: defineAction({
    description: "Sets the household's monthly budget target in cents.",
    request: z.object({ amountCents: z.number().int().min(0).max(100_000_000) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.settings)
        .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "monthly_budget_cents")));
      if (existing[0]) {
        await db
          .update(schema.settings)
          .set({ value: String(args.amountCents) })
          .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "monthly_budget_cents")));
      } else {
        await db
          .insert(schema.settings)
          .values({ householdId: hid(ctx), key: "monthly_budget_cents", value: String(args.amountCents) });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setHouseholdName: defineAction({
    description: "Sets the household display name shown in Settings and the Home Hub header area.",
    request: z.object({ name: z.string().trim().min(1).max(60) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "household_name")));
      if (existing[0]) {
        await db.update(schema.settings).set({ value: args.name }).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "household_name")));
      } else {
        await db.insert(schema.settings).values({ householdId: hid(ctx), key: "household_name", value: args.name });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setBackgroundColor: defineAction({
    description: "Sets the background palette for the whole hub (Settings → Appearance). Everyone in the hub sees it. Same standing as the household name: any member may change it.",
    request: z.object({
      color: z.enum(["navy", "forest", "plum", "slate", "charcoal", "teal", "cream", "sage"]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "background_color")));
      if (existing[0]) {
        await db.update(schema.settings).set({ value: args.color }).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "background_color")));
      } else {
        await db.insert(schema.settings).values({ householdId: hid(ctx), key: "background_color", value: args.color });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setHouseholdColor: defineAction({
    description: "Sets the household's own color — whole-household events show in this color. Same standing as the household name: any member may change it.",
    request: z.object({ color: colorStr }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.households)
        .set({ color: args.color })
        .where(eq(schema.households.id, hid(ctx)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setTipJarUrl: defineAction({
    description:
      "Sets the tip jar link shown in Settings and on the Support Us bar — the app owner's tip page that the Leave a tip button opens. This link is GLOBAL: it shows on every hub, and only the app owner (an owner of household 1) can change it. An empty string removes the tip jar link.",
    request: z.object({ url: z.string().trim().max(500) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireAppOwner(ctx);
      const db = ctx.db<typeof schema>();
      const value = args.url;
      if (value) {
        let parsed: URL;
        try {
          parsed = new URL(value);
        } catch {
          throw new Error("That doesn't look like a valid link. Paste the full web address, starting with https://");
        }
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
          throw new Error("Tip links must start with https://");
        }
      }
      const existing = await db.select().from(schema.settings).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "tip_jar_url")));
      if (!value) {
        if (existing[0]) {
          await db.delete(schema.settings).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "tip_jar_url")));
        }
      } else if (existing[0]) {
        await db.update(schema.settings).set({ value }).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "tip_jar_url")));
      } else {
        await db.insert(schema.settings).values({ householdId: APP_OWNER_HOUSEHOLD_ID, key: "tip_jar_url", value });
      }
      // Saving a tip link brings the Support Us bar back at the top if it
      // had been removed with its X.
      if (value) {
        await db.delete(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "tip_jar_hidden")));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setTipJarHidden: defineAction({
    description:
      "Shows or hides the Support Us (tip jar) bar at the top of the app. Hiding it with the X at the top only removes that top bar — the tip link stays saved in Settings and the bar can be shown again there. Only the hub owner can change it.",
    request: z.object({ hidden: z.boolean() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      if (!args.hidden) {
        await db.delete(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "tip_jar_hidden")));
      } else {
        const existing = await db.select().from(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "tip_jar_hidden")));
        if (existing[0]) {
          await db.update(schema.settings).set({ value: "1" }).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "tip_jar_hidden")));
        } else {
          await db.insert(schema.settings).values({ householdId: hid(ctx), key: "tip_jar_hidden", value: "1" });
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setContactEmail: defineAction({
    description:
      "Sets the Contact Us email shown in Helpful Hub — the app owner's contact address that the Contact Us / Email us button opens (mailto:). This email is GLOBAL: it shows on every hub, and only the app owner (an owner of household 1) can change it. An empty string removes it. No email is invented or prefilled; the app owner supplies their own address.",
    request: z.object({ contactEmail: z.string().trim().max(200) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireAppOwner(ctx);
      const db = ctx.db<typeof schema>();
      const value = args.contactEmail;
      if (value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        throw new Error("That doesn't look like a valid email address. Check it and try again.");
      }
      const existing = await db.select().from(schema.settings).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "contact_email")));
      if (!value) {
        if (existing[0]) {
          await db.delete(schema.settings).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "contact_email")));
        }
      } else if (existing[0]) {
        await db.update(schema.settings).set({ value }).where(and(eq(schema.settings.householdId, APP_OWNER_HOUSEHOLD_ID), eq(schema.settings.key, "contact_email")));
      } else {
        await db.insert(schema.settings).values({ householdId: APP_OWNER_HOUSEHOLD_ID, key: "contact_email", value });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setHomeHubLayout: defineAction({
    description:
      "Saves the Home Hub card layout from Settings: the order cards appear in and which cards are hidden from the Home Hub. Hiding a card only hides it — its data stays in its own tab and the card can be added back. Only the hub creator can change the layout.",
    request: z.object({
      order: z.array(homeHubSectionId).min(1).max(13),
      hidden: z.array(homeHubSectionId).max(13).default([]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await requireHubCreator(ctx, "Only the hub creator can change the Home Hub layout.");
      // Dedupe order and append any missing sections in default order so
      // a partial client list can never lose a card permanently.
      const seen = new Set<string>();
      const order: HomeHubSectionId[] = [];
      for (const id of args.order) {
        if (!seen.has(id)) {
          seen.add(id);
          order.push(id);
        }
      }
      for (const id of HOME_HUB_SECTION_IDS) {
        if (!seen.has(id)) order.push(id);
      }
      const hidden = [...new Set(args.hidden)];
      const value = JSON.stringify({ order, hidden });
      const existing = await db
        .select()
        .from(schema.settings)
        .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "home_hub_layout")));
      if (existing[0]) {
        await db
          .update(schema.settings)
          .set({ value })
          .where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "home_hub_layout")));
      } else {
        await db.insert(schema.settings).values({ householdId: hid(ctx), key: "home_hub_layout", value });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  resetHomeHubLayout: defineAction({
    description:
      "Resets the Home Hub to its default card order with every card shown again, clearing any layout saved from Settings. Only the hub creator can reset the layout.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await requireHubCreator(ctx, "Only the hub creator can change the Home Hub layout.");
      await db.delete(schema.settings).where(and(eq(schema.settings.householdId, hid(ctx)), eq(schema.settings.key, "home_hub_layout")));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addVehicle: defineAction({
    description: "Adds a vehicle for auto maintenance tracking.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      year: z.number().int().min(1950).max(2100).nullable().default(null),
      make: z.string().trim().max(40).default(""),
      model: z.string().trim().max(40).default(""),
      mileage: z.number().int().min(0).max(2000000).nullable().default(null),
      notes: z.string().trim().max(300).default(""),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.insert(schema.vehicles).values({
        householdId: hid(ctx),
        name: args.name, year: args.year, make: args.make, model: args.model, mileage: args.mileage, notes: args.notes,
      }).returning({ id: schema.vehicles.id });
      const row = rows[0];
      if (!row) throw new Error("addVehicle: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateVehicle: defineAction({
    description: "Edits a vehicle's name, year, make, model, mileage, or notes.",
    request: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      year: z.number().int().min(1950).max(2100).nullable(),
      make: z.string().trim().max(40),
      model: z.string().trim().max(40),
      mileage: z.number().int().min(0).max(2000000).nullable(),
      notes: z.string().trim().max(300),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db.update(schema.vehicles).set({
        name: args.name, year: args.year, make: args.make, model: args.model, mileage: args.mileage, notes: args.notes,
      }).where(and(eq(schema.vehicles.householdId, hid(ctx)), eq(schema.vehicles.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteVehicle: defineAction({
    description: "Deletes a vehicle and all of its maintenance tasks.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.autoTasks).where(and(eq(schema.autoTasks.householdId, hid(ctx)), eq(schema.autoTasks.vehicleId, args.id)));
      await db.delete(schema.vehicles).where(and(eq(schema.vehicles.householdId, hid(ctx)), eq(schema.vehicles.id, args.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addAutoTask: defineAction({
    description: "Adds an auto maintenance task for a vehicle, with a due date and optional due mileage and cost.",
    request: z.object({
      vehicleId: z.number().int().positive(),
      title: z.string().trim().min(1).max(120),
      dueDate: dateStr,
      dueMileage: z.number().int().min(0).max(2000000).nullable().default(null),
      costCents: z.number().int().min(0).max(100000000).nullable().default(null),
      notes: z.string().trim().max(300).default(""),
    }),
    response: idResponse,
    async handler(ctx, args) {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.vehicles, args.vehicleId, "That vehicle");
      const rows = await db.insert(schema.autoTasks).values({
        householdId: hid(ctx),
        vehicleId: args.vehicleId, title: args.title, dueDate: args.dueDate, dueMileage: args.dueMileage, costCents: args.costCents, notes: args.notes,
      }).returning({ id: schema.autoTasks.id });
      const row = rows[0];
      if (!row) throw new Error("addAutoTask: insert returned no rows");
      ctx.invalidateQueries();
      const vehicleRows = await db
        .select()
        .from(schema.vehicles)
        .where(eq(schema.vehicles.id, args.vehicleId));
      await notifyHouseholdOfAdd(ctx, {
        kind: "auto",
        itemId: row.id,
        title: args.title,
        vehicleName: vehicleRows[0]?.name ?? null,
        dueDate: args.dueDate,
      });
      await recordHubActivity(ctx, { verb: "added", itemType: "auto service", itemTitle: args.title, itemId: row.id });
      return { id: row.id };
    },
  }),

  updateAutoTask: defineAction({
    description: "Edits an auto maintenance task.",
    request: z.object({
      id: z.number().int().positive(),
      vehicleId: z.number().int().positive(),
      title: z.string().trim().min(1).max(120),
      dueDate: dateStr,
      dueMileage: z.number().int().min(0).max(2000000).nullable(),
      costCents: z.number().int().min(0).max(100000000).nullable(),
      notes: z.string().trim().max(300),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      await requireRowInHousehold(ctx, schema.vehicles, args.vehicleId, "That vehicle");
      await db.update(schema.autoTasks).set({
        vehicleId: args.vehicleId, title: args.title, dueDate: args.dueDate, dueMileage: args.dueMileage, costCents: args.costCents, notes: args.notes,
      }).where(and(eq(schema.autoTasks.householdId, hid(ctx)), eq(schema.autoTasks.id, args.id)));
      ctx.invalidateQueries();
      await recordHubActivity(ctx, { verb: "edited", itemType: "auto service", itemTitle: args.title, itemId: args.id });
      return { ok: true };
    },
  }),

  toggleAutoTask: defineAction({
    description: "Marks an auto maintenance task done or not done, recording the completion date when done.",
    request: z.object({ id: z.number().int().positive(), done: z.boolean(), completedDate: dateStr.nullable().default(null) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.autoTasks).where(and(eq(schema.autoTasks.householdId, hid(ctx)), eq(schema.autoTasks.id, args.id)));
      await db.update(schema.autoTasks).set({
        done: args.done ? 1 : 0,
        completedDate: args.done ? (args.completedDate ?? todayKeyServer()) : null,
      }).where(and(eq(schema.autoTasks.householdId, hid(ctx)), eq(schema.autoTasks.id, args.id)));
      ctx.invalidateQueries();
      if (args.done && existing[0] && existing[0].done !== 1) {
        await recordHubActivity(ctx, { verb: "checked off", itemType: "auto service", itemTitle: existing[0].title, itemId: existing[0].id });
      }
      return { ok: true };
    },
  }),

  deleteAutoTask: defineAction({
    description: "Deletes an auto maintenance task.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await requireNotKid(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.autoTasks).where(and(eq(schema.autoTasks.householdId, hid(ctx)), eq(schema.autoTasks.id, args.id)));
      await db.delete(schema.autoTasks).where(and(eq(schema.autoTasks.householdId, hid(ctx)), eq(schema.autoTasks.id, args.id)));
      ctx.invalidateQueries();
      if (existing[0]) {
        await recordHubActivity(ctx, { verb: "deleted", itemType: "auto service", itemTitle: existing[0].title, itemId: existing[0].id });
      }
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
