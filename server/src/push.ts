import * as webpush from "web-push";
import { and, eq, lt, ne } from "drizzle-orm";
import * as schema from "./schema";
import { alertCrossed, fetchQuote, priceToCents } from "./stocks";

/* ------------------------- Web push notifications ------------------------- */
/* Due reminders reach people even when the hub isn't open. The browser
   registers a service worker (client/public/sw.js) and subscribes with
   the VAPID public key; the server sends pushes to those subscriptions
   when a reminder fires or something goes past due. The due-item logic
   below mirrors client/src/hub.ts (reminderOccurrences / pastDueItems)
   so push and the in-app alerts agree on what "due" means.
 *
 * Keys come from environment variables only — never from the repo:
 * VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (a P-256 pair, generated with
 * web-push's generateVAPIDKeys). If they aren't set, push is simply off:
 * subscriptions can't be saved and the checker reports unconfigured
 * instead of crashing. The public key is also baked into the client
 * (client/src/push.ts) — it must match VAPID_PUBLIC_KEY.
 *
 * Time: hub dates are household wall-clock, and the household is in
 * Chicago, so "now" is computed in America/Chicago, not server (UTC)
 * time. All comparisons happen in wall-clock space (date key + minutes
 * since midnight), which is exactly what the client does in the browser. */

export const HOUSEHOLD_TIME_ZONE = "America/Chicago";
const VAPID_SUBJECT = "mailto:helpfulhub.support@gmail.com";

export function pushConfigured(): boolean {
  return Boolean(
    process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim(),
  );
}

let vapidReady = false;
function ensureVapid(): void {
  if (vapidReady) return;
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) {
    throw new Error(
      "Push notifications aren't set up yet — the app owner needs to add the VAPID keys first.",
    );
  }
  webpush.setVapidDetails(VAPID_SUBJECT, publicKey, privateKey);
  vapidReady = true;
}

export type PushPayload = { title: string; body: string; tag: string };

export type PushSubscriptionRow = {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type SendFn = (sub: PushSubscriptionRow, payload: PushPayload) => Promise<void>;

async function realSend(sub: PushSubscriptionRow, payload: PushPayload): Promise<void> {
  ensureVapid();
  await webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify(payload),
    { urgency: "high" },
  );
}

/** The push service says this subscription is gone (410 Gone / 404) when
    the browser unsubscribed or the app was removed — drop the row so we
    stop trying it. Any other failure is transient: keep the row. */
function isGoneError(err: any): boolean {
  return err?.statusCode === 410 || err?.statusCode === 404;
}

/* ------------------------- Wall-clock helpers ------------------------- */

function chicagoParts(date: Date): { dateKey: string; minutes: number } {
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

function dayNum(dateKey: string): number {
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** One comparable number for a wall-clock moment: days * 1440 + minutes. */
function momentNum(dateKey: string, minutes: number): number {
  return dayNum(dateKey) * 1440 + minutes;
}

function timeToMinutes(time: string): number {
  const [hh = 0, mm = 0] = time.split(":").map(Number);
  return hh * 60 + mm;
}

/** Whole days between two YYYY-MM-DD keys (UTC math, so DST can't shift it). */
function dayDiff(a: string, b: string): number {
  const [ay = 1970, am = 1, ad = 1] = a.split("-").map(Number);
  const [by = 1970, bm = 1, bd = 1] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** Shift a YYYY-MM-DD key by n days. */
function shiftDayKey(key: string, n: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** Does this event rule have an occurrence on `day`? Mirrors
    client/src/hub.ts eventOccursOnDay. Yearly repeats on the same
    month and day, with Feb 29 falling back to Feb 28 in non-leap years. */
function eventOccursOnDay(
  ev: { date: string; repeatPattern?: string | null; repeatUntil?: string | null },
  day: string,
): boolean {
  if (day < ev.date) return false;
  if (ev.repeatUntil && day > ev.repeatUntil) return false;
  const dow = (key: string) => {
    const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  };
  const dom = (key: string) => Number(key.split("-")[2]);
  const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  switch (ev.repeatPattern ?? "none") {
    case "daily":
      return true;
    case "weekly":
      return dow(day) === dow(ev.date);
    case "biweekly": {
      if (dow(day) !== dow(ev.date)) return false;
      return Math.floor(dayDiff(ev.date, day) / 7) % 2 === 0;
    }
    case "monthly":
      return dom(day) === dom(ev.date);
    case "yearly": {
      const [sm, sd] = ev.date.slice(5).split("-").map(Number);
      const [dy, dm, dd] = day.split("-").map(Number);
      if (dm !== sm) return false;
      if (dd === sd) return true;
      return sd === 29 && sm === 2 && dd === 28 && !isLeapYear(dy);
    }
    default:
      return day === ev.date;
  }
}

/** Every occurrence date of a rule inside [fromKey, toKey]. Mirrors
    client/src/hub.ts eventOccurrenceDates; the caller keeps the range
    short and the loop is capped so a wide range can't spin. */
function eventOccurrenceDates(
  ev: { date: string; repeatPattern?: string | null; repeatUntil?: string | null },
  fromKey: string,
  toKey: string,
): string[] {
  const out: string[] = [];
  if ((ev.repeatPattern ?? "none") === "none") {
    if (ev.date >= fromKey && ev.date <= toKey) out.push(ev.date);
    return out;
  }
  const end = ev.repeatUntil && ev.repeatUntil < toKey ? ev.repeatUntil : toKey;
  let d = ev.date > fromKey ? ev.date : fromKey;
  for (let i = 0; i < 370 && d <= end; i++) {
    if (eventOccursOnDay(ev, d)) out.push(d);
    d = shiftDayKey(d, 1);
  }
  return out;
}

function monthOf(key: string): string {
  return key.slice(0, 7);
}

function shiftMonth(monthKey: string, n: number): string {
  const [y = 1970, m = 1] = monthKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "Today 9:00 AM", "Tomorrow 6:30 PM", or "Mon, Dec 7 9:00 AM". */
function formatDue(dateKey: string, minutes: number, todayKey: string): string {
  const hh = Math.floor(minutes / 60);
  const mm = minutes % 60;
  const suffix = hh >= 12 ? "PM" : "AM";
  const h = hh % 12 === 0 ? 12 : hh % 12;
  const clock = `${h}:${String(mm).padStart(2, "0")} ${suffix}`;
  if (dateKey === todayKey) return `Today ${clock}`;
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  // The date key is already a Chicago wall-clock date, so format the
  // UTC-midnight instant in UTC — formatting it in Chicago time would
  // shift it back to the previous evening and label the wrong day.
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
  if (dateKey === addDaysKey(todayKey, 1)) return `Tomorrow ${clock}`;
  return `${label} ${clock}`;
}

function addDaysKey(key: string, n: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** "Mon, Dec 1" for a past due date. The key is already a Chicago
    wall-clock date, so format in UTC (see formatDue). */
function formatDueDay(dateKey: string): string {
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/* ------------------------- Bill helpers (mirror hub.ts) ------------------------- */

function billStartMonth(bill: any): string {
  if (bill.startMonth) return bill.startMonth;
  const created = bill.createdAt instanceof Date ? bill.createdAt : new Date(bill.createdAt);
  return monthOf(chicagoParts(created).dateKey);
}

function billDueKeyForMonth(bill: any, monthKey: string): string | null {
  if (bill.dueDay == null) return null;
  if (monthKey < billStartMonth(bill)) return null;
  const [y = 1970, m = 1] = monthKey.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const day = Math.min(bill.dueDay, daysInMonth);
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function billFrequency(bill: any): string {
  return bill.frequency === "once" ||
    bill.frequency === "weekly" ||
    bill.frequency === "biweekly" ||
    bill.frequency === "every_x_days" ||
    bill.frequency === "yearly"
    ? bill.frequency
    : "monthly";
}

/** Days between occurrences for non-monthly bills (null = monthly or yearly). */
function billFrequencyStepDays(bill: any): number | null {
  const f = billFrequency(bill);
  if (f === "weekly") return 7;
  if (f === "biweekly") return 14;
  if (f === "every_x_days") {
    const n = Number(bill.frequencyDays);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
  }
  return null;
}

/** The anchor: the bill's due date in its starting month. Only dates
    on or after it count. */
function billAnchorKey(bill: any): string | null {
  return billDueKeyForMonth(bill, billStartMonth(bill));
}

/** A yearly bill's due date in `year`: same month and day as the
    anchor, with Feb 29 falling back to Feb 28 in non-leap years. */
function billYearlyKeyForYear(bill: any, year: number): string | null {
  const anchor = billAnchorKey(bill);
  if (!anchor) return null;
  const [, am, ad] = anchor.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, am, 0)).getUTCDate();
  const day = Math.min(ad, daysInMonth);
  return `${year}-${String(am).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** True when `dateKey` is an occurrence date of the bill. */
function billOccursOn(bill: any, dateKey: string): boolean {
  const anchor = billAnchorKey(bill);
  if (!anchor) return false;
  if (billFrequency(bill) === "once") return dateKey === anchor;
  if (billFrequency(bill) === "yearly") {
    if (dateKey < anchor) return false;
    const [y] = dateKey.split("-").map(Number);
    return billYearlyKeyForYear(bill, y) === dateKey;
  }
  const step = billFrequencyStepDays(bill);
  if (step == null) return billDueKeyForMonth(bill, monthOf(dateKey)) === dateKey;
  if (dateKey < anchor) return false;
  return (dayNum(dateKey) - dayNum(anchor)) % step === 0;
}

/** Occurrence dates of a bill in [fromKey, throughKey], oldest first. */
function billOccurrenceKeysInRange(bill: any, fromKey: string, throughKey: string, maxCount = 400): string[] {
  const anchor = billAnchorKey(bill);
  if (!anchor) return [];
  if (billFrequency(bill) === "once") {
    return anchor >= fromKey && anchor <= throughKey ? [anchor] : [];
  }
  if (billFrequency(bill) === "yearly") {
    const out: string[] = [];
    const startYear = Number(anchor.slice(0, 4));
    const endYear = Number(throughKey.slice(0, 4));
    for (let y = startYear; y <= endYear && out.length < maxCount; y++) {
      const dk = billYearlyKeyForYear(bill, y);
      if (dk && dk >= fromKey && dk <= throughKey) out.push(dk);
    }
    return out;
  }
  const step = billFrequencyStepDays(bill);
  if (step == null) {
    const out: string[] = [];
    let mk = monthOf(fromKey);
    const endMk = monthOf(throughKey);
    while (mk <= endMk && out.length < maxCount) {
      const dk = billDueKeyForMonth(bill, mk);
      if (dk && dk >= fromKey && dk <= throughKey) out.push(dk);
      mk = shiftMonth(mk, 1);
    }
    return out;
  }
  const out: string[] = [];
  let k = 0;
  if (fromKey > anchor) k = Math.ceil((dayNum(fromKey) - dayNum(anchor)) / step);
  while (out.length < maxCount) {
    const dk = addDaysKey(anchor, k * step);
    if (dk > throughKey) break;
    out.push(dk);
    k++;
  }
  return out;
}

function isBillPaid(payments: any[], billId: number, monthKey: string): boolean {
  return payments.some((p) => p.billId === billId && p.monthKey === monthKey);
}

/** True when the bill's occurrence on `dueKey` is marked paid — by its
    own payment row, or by a legacy row (no due_key) for that month. */
function isBillOccurrencePaid(payments: any[], billId: number, dueKey: string): boolean {
  const mk = monthOf(dueKey);
  return payments.some(
    (p) => p.billId === billId && (p.dueKey === dueKey || (p.dueKey == null && p.monthKey === mk)),
  );
}

type BillOccurrence = { bill: any; dueKey: string; monthKey: string; overdue: boolean; paid: boolean };

function unpaidDueOccurrences(bills: any[], payments: any[], throughKey: string): BillOccurrence[] {
  const today = throughKey;
  const out: BillOccurrence[] = [];
  for (const bill of bills) {
    if (bill.dueDay == null) continue;
    const anchor = billAnchorKey(bill);
    if (!anchor || anchor > throughKey) continue;
    // Oldest unpaid occurrence, walking occurrences from the anchor
    // (cap 400) — it stays on the board until marked paid, and a bill
    // never piles up later occurrences here.
    let found: BillOccurrence | null = null;
    for (const dueKey of billOccurrenceKeysInRange(bill, anchor, throughKey, 400)) {
      if (isBillOccurrencePaid(payments, bill.id, dueKey)) continue;
      found = { bill, dueKey, monthKey: monthOf(dueKey), overdue: dueKey < today, paid: false };
      break;
    }
    if (found) out.push(found);
  }
  return out.sort((a, b) => a.dueKey.localeCompare(b.dueKey));
}

function nextBillDueKey(bill: any, fromKey: string): string | null {
  if (bill.dueDay == null) return null;
  const anchor = billAnchorKey(bill);
  if (!anchor) return null;
  if (billFrequency(bill) === "yearly") {
    if (fromKey <= anchor) return anchor;
    const [fy] = fromKey.split("-").map(Number);
    const thisYear = billYearlyKeyForYear(bill, fy);
    if (thisYear && thisYear >= fromKey) return thisYear;
    return billYearlyKeyForYear(bill, fy + 1);
  }
  const step = billFrequencyStepDays(bill);
  if (step == null) {
    const startMonth = billStartMonth(bill);
    if (monthOf(fromKey) < startMonth) return billDueKeyForMonth(bill, startMonth);
    const thisMonth = billDueKeyForMonth(bill, monthOf(fromKey));
    if (thisMonth && thisMonth >= fromKey) return thisMonth;
    return billDueKeyForMonth(bill, shiftMonth(monthOf(fromKey), 1));
  }
  if (fromKey <= anchor) return anchor;
  const k = Math.ceil((dayNum(fromKey) - dayNum(anchor)) / step);
  return addDaysKey(anchor, k * step);
}

function currentBillOccurrence(bill: any, payments: any[], fromKey: string): BillOccurrence | null {
  const unpaid = unpaidDueOccurrences([bill], payments, fromKey);
  if (unpaid[0]) return unpaid[0];
  const next = nextBillDueKey(bill, fromKey);
  if (!next) return null;
  return { bill, dueKey: next, monthKey: monthOf(next), overdue: false, paid: isBillOccurrencePaid(payments, bill.id, next) };
}

/* ------------------------- Due items ------------------------- */

const MEAL_SLOT_TIMES: Record<string, { label: string; time: string }> = {
  breakfast: { label: "Breakfast", time: "08:00" },
  lunch: { label: "Lunch", time: "12:30" },
  dinner: { label: "Dinner", time: "18:30" },
};

const REMINDER_OFFSET_LABELS: Record<number, string> = {
  0: "At due time",
  15: "15 min before",
  30: "30 min before",
  60: "1 hour before",
  120: "2 hours before",
  180: "3 hours before",
  1440: "1 day before",
  2880: "2 days before",
  4320: "3 days before",
  10080: "1 week before",
};

function offsetLabel(minutes: number): string {
  return REMINDER_OFFSET_LABELS[minutes] ?? `${minutes} min before`;
}

export type DuePushItem = PushPayload & {
  key: string;
  /** What the push is about — the sweep skips bill pushes for Kid
      logins (kids never see bills, so they never get bill pushes). */
  kind: "bill" | "event" | "chore" | "meal" | "auto";
};

type HubRows = {
  reminders: any[];
  reminderDismissals: any[];
  events: any[];
  chores: any[];
  meals: any[];
  bills: any[];
  billPayments: any[];
  vehicles: any[];
  autoTasks: any[];
};

/** Every reminder firing and past-due item that should push right now —
    the same set the in-app notifications use (see client/src/hub.ts).
    Reminders fire once, when their fire time passes (bills any time, other
    items while their due moment is within the last 48 hours, matching the
    client); past-due items push once per day while they stay past due. */
export function collectDuePushItems(rows: HubRows, now: Date = new Date()): DuePushItem[] {
  const { dateKey: todayKey, minutes: nowMinutes } = chicagoParts(now);
  const nowNum = momentNum(todayKey, nowMinutes);
  const out: DuePushItem[] = [];
  const dismissed = new Set(
    rows.reminderDismissals.map((d) => `${d.reminderId}:${d.occurrenceKey}`),
  );

  for (const r of rows.reminders) {
    let title = "";
    let kindLabel = "";
    let allDayItem = false;
    // One firing per (reminder, occurrence): the checks below run once
    // per candidate occurrence, so a recurring event's reminder fires
    // for every occurrence instead of only the stored start date.
    const consider = (dueKey: string, dueMinutes: number, occurrenceKey: string) => {
      const dueNum = momentNum(dueKey, dueMinutes);
      const fireNum = dueNum - r.offsetMinutes;
      if (dismissed.has(`${r.id}:${occurrenceKey}`)) return;
      if (fireNum > nowNum) return;
      // Same 48-hour window as the in-app alerts: a reminder whose due
      // moment is more than 48 hours past doesn't push (except bills,
      // whose unpaid occurrence stays due until paid).
      if (r.itemType !== "bill" && dueNum < nowNum - 48 * 60) return;
      const key = `reminder-${r.id}-${occurrenceKey}`;
      out.push({
        key,
        kind: r.itemType,
        title: `Reminder: ${title}`,
        body: `${kindLabel} due ${allDayItem ? `${formatDueDay(dueKey)} · All day` : formatDue(dueKey, dueMinutes, todayKey)} — ${offsetLabel(r.offsetMinutes)}`,
        tag: key,
      });
    };
    if (r.itemType === "event") {
      const ev = rows.events.find((e) => String(e.id) === r.itemKey);
      if (!ev) continue;
      title = ev.title;
      kindLabel = "Event";
      // All-day events have no time — their reminder fires at 09:00,
      // the same fixed morning time chores already use.
      allDayItem = ev.allDay === 1 || !ev.time;
      const dueMinutes = allDayItem ? timeToMinutes("09:00") : timeToMinutes(ev.time);
      // Window covers the 48-hour lookback plus the longest offset
      // (1 week before); anything outside it can't fire right now.
      for (const occDate of eventOccurrenceDates(ev, shiftDayKey(todayKey, -3), shiftDayKey(todayKey, 8))) {
        consider(occDate, dueMinutes, occDate);
      }
    } else if (r.itemType === "chore") {
      const ch = rows.chores.find((c) => String(c.id) === r.itemKey);
      if (!ch || ch.done) continue;
      title = ch.title;
      kindLabel = "Chore";
      consider(ch.dueDate, timeToMinutes("09:00"), ch.dueDate);
    } else if (r.itemType === "meal") {
      const [date = "", slot = ""] = String(r.itemKey).split(":");
      const meal = rows.meals.find((m) => m.date === date && m.slot === slot);
      if (!meal) continue;
      const meta = MEAL_SLOT_TIMES[meal.slot] ?? { label: meal.slot, time: "12:00" };
      title = `${meta.label}: ${meal.dish}`;
      kindLabel = "Meal";
      consider(meal.date, timeToMinutes(meta.time), r.itemKey);
    } else if (r.itemType === "bill") {
      const bill = rows.bills.find((b) => String(b.id) === r.itemKey);
      if (!bill || bill.dueDay == null) continue;
      const occ =
        unpaidDueOccurrences([bill], rows.billPayments, todayKey)[0] ??
        currentBillOccurrence(bill, rows.billPayments, todayKey);
      if (!occ) continue;
      // A paid occurrence never rings — it already moved to its paid date.
      if (occ.paid) continue;
      title = `Bill due: ${bill.name}`;
      kindLabel = "Bill";
      // The bill rings at its own reminder time (09:00 for bills saved
      // before the time picker existed). The occurrence key is the due
      // date so each occurrence rings (and dismisses) on its own — a
      // weekly bill rings every week, not once a month.
      consider(occ.dueKey, timeToMinutes(bill.reminderTime ?? "09:00"), occ.dueKey);
    } else {
      continue;
    }
  }

  // Past due: unpaid bills, unfinished chores, open auto service past
  // their due date — once per day per item (the date is in the key).
  const pastDue: { kind: "bill" | "chore" | "auto"; kindLabel: string; key: string; title: string; dueKey: string; daysOverdue: number }[] = [];
  for (const occ of unpaidDueOccurrences(rows.bills, rows.billPayments, todayKey)) {
    if (!occ.overdue) continue;
    pastDue.push({
      kind: "bill",
      kindLabel: "Bill",
      key: `bill-${occ.bill.id}-${occ.dueKey}`,
      title: occ.bill.name,
      dueKey: occ.dueKey,
      daysOverdue: Math.max(1, dayNum(todayKey) - dayNum(occ.dueKey)),
    });
  }
  for (const c of rows.chores) {
    if (c.done || c.dueDate >= todayKey) continue;
    pastDue.push({
      kind: "chore",
      kindLabel: "Chore",
      key: `chore-${c.id}-${c.dueDate}`,
      title: c.title,
      dueKey: c.dueDate,
      daysOverdue: Math.max(1, dayNum(todayKey) - dayNum(c.dueDate)),
    });
  }
  for (const t of rows.autoTasks ?? []) {
    if (t.done || t.dueDate >= todayKey) continue;
    const veh = (rows.vehicles ?? []).find((v) => v.id === t.vehicleId);
    pastDue.push({
      kind: "auto",
      kindLabel: "Auto service",
      key: `auto-${t.id}-${t.dueDate}`,
      title: veh ? `${t.title} — ${veh.name}` : t.title,
      dueKey: t.dueDate,
      daysOverdue: Math.max(1, dayNum(todayKey) - dayNum(t.dueDate)),
    });
  }
  for (const item of pastDue) {
    const key = `pastdue-${item.key}-${todayKey}`;
    out.push({
      key,
      kind: item.kind,
      title: `Past due: ${item.title}`,
      body: `${item.kindLabel} was due ${formatDueDay(item.dueKey)} · ${item.daysOverdue} day${item.daysOverdue === 1 ? "" : "s"} overdue`,
      tag: key,
    });
  }
  return out;
}

/* ------------------------- Periodic check ------------------------- */

export type PushCheckResult = {
  configured: boolean;
  households: number;
  due: number;
  sent: number;
  pruned: number;
};

async function loadHouseholdRows(db: any, householdId: number): Promise<HubRows> {
  const h = householdId;
  const [reminders, reminderDismissals, events, chores, meals, bills, billPayments, vehicles, autoTasks] =
    await Promise.all([
      db.select().from(schema.reminders).where(eq(schema.reminders.householdId, h)),
      db.select().from(schema.reminderDismissals).where(eq(schema.reminderDismissals.householdId, h)),
      db.select().from(schema.events).where(eq(schema.events.householdId, h)),
      db.select().from(schema.chores).where(eq(schema.chores.householdId, h)),
      db.select().from(schema.mealPlans).where(eq(schema.mealPlans.householdId, h)),
      db.select().from(schema.bills).where(eq(schema.bills.householdId, h)),
      db.select().from(schema.billPayments).where(eq(schema.billPayments.householdId, h)),
      db.select().from(schema.vehicles).where(eq(schema.vehicles.householdId, h)),
      db.select().from(schema.autoTasks).where(eq(schema.autoTasks.householdId, h)),
    ]);
  return { reminders, reminderDismissals, events, chores, meals, bills, billPayments, vehicles, autoTasks };
}

/* ------------------------- Stock price alerts ------------------------- */
/* Price reminders ride the same 5-minute sweep, but unlike due items
   they are per-account: only the devices of the account that set the
   reminder get the push, never the whole household. An alert fires
   once — the fired flag on its row is the record, so a later sweep
   never repeats it. When the price can't be loaded, or the account
   has no subscribed devices, the alert simply stays unfired and the
   next sweep retries it. */

async function checkStockPriceAlerts(
  db: any,
  send: SendFn,
  result: PushCheckResult,
): Promise<void> {
  const alerts = await db
    .select({
      alert: schema.stockAlerts,
      accountId: schema.accounts.id,
      isKid: schema.accounts.isKid,
    })
    .from(schema.stockAlerts)
    .innerJoin(schema.accounts, eq(schema.accounts.id, schema.stockAlerts.accountId))
    .where(eq(schema.stockAlerts.fired, 0));
  if (alerts.length === 0) return;
  // One quote fetch per distinct symbol, shared across alerts.
  const symbols = [...new Set(alerts.map((a: any) => String(a.alert.symbol)))];
  const prices = new Map<string, number | null>();
  for (const symbol of symbols) {
    try {
      const q = await fetchQuote(symbol);
      prices.set(symbol, q.price != null ? priceToCents(q.price) : null);
    } catch {
      prices.set(symbol, null);
    }
  }
  const subs = await db
    .select({
      id: schema.pushSubscriptions.id,
      accountId: schema.pushSubscriptions.accountId,
      endpoint: schema.pushSubscriptions.endpoint,
      p256dh: schema.pushSubscriptions.p256dh,
      auth: schema.pushSubscriptions.auth,
    })
    .from(schema.pushSubscriptions);
  const subsByAccount = new Map<number, typeof subs>();
  for (const sub of subs) {
    const list = subsByAccount.get(sub.accountId) ?? [];
    list.push(sub);
    subsByAccount.set(sub.accountId, list);
  }
  for (const row of alerts) {
    // Kid Safe View: kids can't set price alerts, and a login marked
    // kid after setting one stops getting them.
    if (row.isKid === 1) continue;
    const currentCents = prices.get(String(row.alert.symbol));
    if (currentCents == null) continue;
    if (!alertCrossed(row.alert.direction, currentCents, row.alert.targetPriceCents)) continue;
    const mySubs = subsByAccount.get(row.accountId) ?? [];
    if (mySubs.length === 0) continue;
    const priceDollars = (currentCents / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const targetDollars = (row.alert.targetPriceCents / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const verb = row.alert.direction === "above" ? "hit" : "fell to";
    let delivered = 0;
    for (const sub of mySubs) {
      try {
        await send(sub, {
          title: `${row.alert.symbol} ${verb} $${targetDollars}`,
          body: `${row.alert.symbol} is now $${priceDollars} — your price reminder fired.`,
          tag: `stock-alert-${row.alert.id}`,
        });
        delivered++;
      } catch (err: any) {
        if (isGoneError(err)) {
          await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id));
          result.pruned++;
        }
        // Transient failure: keep the subscription; the alert stays
        // unfired, so the next sweep retries it.
      }
    }
    if (delivered > 0) {
      result.due++;
      result.sent++;
      await db
        .update(schema.stockAlerts)
        .set({ fired: 1, firedAt: new Date() })
        .where(eq(schema.stockAlerts.id, row.alert.id));
    }
  }
}

/* ------------------------- "Someone added something" ------------------------- */
/* When anyone adds a calendar event, a bill, or an auto maintenance
   service, every OTHER person in the hub gets a push about it — the
   actor already knows, so they never get one about their own add.
   This sends immediately from the create action (not via the 5-minute
   sweep — an "added" notice that arrives 5 minutes late feels broken),
   and it is strictly best-effort: it never throws, so a push failure
   can never lose the item that was just added. Dead subscriptions are
   pruned the same way the sweep prunes them. The per-device opt-out
   needs no extra handling here: opting out unsubscribes the device and
   deletes its server row, so it simply isn't a recipient anymore. */

export type HubAddItem =
  | { kind: "event"; itemId: number; title: string; date: string; time: string | null; allDay: boolean }
  | { kind: "bill"; itemId: number; title: string; amountCents: number; dueDay: number | null; startMonth: string | null }
  | { kind: "auto"; itemId: number; title: string; vehicleName: string | null; dueDate: string }
  | { kind: "chore"; itemId: number; title: string; dueDate: string };

export async function notifyHubAdd(
  db: any,
  householdId: number,
  actorAccountId: number | null,
  item: HubAddItem,
  opts?: { send?: SendFn; now?: Date },
): Promise<{ sent: number; pruned: number }> {
  const out = { sent: 0, pruned: 0 };
  try {
    if (!opts?.send && !pushConfigured()) return out;
    if (actorAccountId == null) return out;
    const actorRows = await db
      .select()
      .from(schema.accounts)
      .where(eq(schema.accounts.id, actorAccountId));
    const actor = actorRows[0];
    if (!actor || actor.householdId !== householdId) return out;
    const actorName = String(actor.name ?? "").trim();
    if (!actorName) return out;

    const now = opts?.now ?? new Date();
    const todayKey = chicagoParts(now).dateKey;
    let title = "";
    let body = "";
    let tag = "";
    if (item.kind === "event") {
      title = `${actorName} added an event`;
      body =
        item.allDay || !item.time
          ? `${item.title} · ${formatDueDay(item.date)} · All day`
          : `${item.title} · ${formatDue(item.date, timeToMinutes(item.time), todayKey)}`;
      tag = `hub-add-event-${item.itemId}`;
    } else if (item.kind === "bill") {
      const amount = (item.amountCents / 100).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      title = `${actorName} added a bill`;
      body = `${item.title} — $${amount}`;
      const nextDue = nextBillDueKey(
        { dueDay: item.dueDay, startMonth: item.startMonth, createdAt: now },
        todayKey,
      );
      if (nextDue) body += ` · due ${formatDueDay(nextDue)}`;
      tag = `hub-add-bill-${item.itemId}`;
    } else if (item.kind === "auto") {
      title = `${actorName} scheduled auto service`;
      body = item.vehicleName ? `${item.title} — ${item.vehicleName}` : item.title;
      body += ` · due ${formatDueDay(item.dueDate)}`;
      tag = `hub-add-auto-${item.itemId}`;
    } else {
      title = `${actorName} added a chore`;
      body = `${item.title} · due ${formatDueDay(item.dueDate)}`;
      tag = `hub-add-chore-${item.itemId}`;
    }

    const subs = await db
      .select({
        id: schema.pushSubscriptions.id,
        accountId: schema.pushSubscriptions.accountId,
        isKid: schema.accounts.isKid,
        endpoint: schema.pushSubscriptions.endpoint,
        p256dh: schema.pushSubscriptions.p256dh,
        auth: schema.pushSubscriptions.auth,
      })
      .from(schema.pushSubscriptions)
      .innerJoin(schema.accounts, eq(schema.accounts.id, schema.pushSubscriptions.accountId))
      .where(
        and(
          eq(schema.accounts.householdId, householdId),
          ne(schema.accounts.id, actorAccountId),
        ),
      );
    if (subs.length === 0) return out;
    const send = opts?.send ?? realSend;
    const payload: PushPayload = { title, body, tag };
    await Promise.all(
      subs.map(async (sub: any) => {
        // Kid Safe View: no "someone added a bill" pushes for kids.
        if (item.kind === "bill" && sub.isKid === 1) return;
        try {
          await send(sub, payload);
          out.sent++;
        } catch (err: any) {
          if (isGoneError(err)) {
            await db
              .delete(schema.pushSubscriptions)
              .where(eq(schema.pushSubscriptions.id, sub.id));
            out.pruned++;
          }
          // Transient failure: keep the subscription; the add itself
          // already succeeded, so there is nothing to retry.
        }
      }),
    );
    return out;
  } catch (err) {
    console.error("hub-add push failed:", err);
    return out;
  }
}

/** One sweep over every household: find newly-due items, push each once
    to every subscribed account in the household, and record the delivery
    so the next sweep skips it. A delivery is only recorded when at least
    one push actually went out — if every send fails for a transient
    reason, the next sweep retries. `send` is injectable for tests. */
export async function runPushCheck(
  db: any,
  opts?: { send?: SendFn; now?: Date },
): Promise<PushCheckResult> {
  const send = opts?.send ?? realSend;
  const result: PushCheckResult = { configured: pushConfigured(), households: 0, due: 0, sent: 0, pruned: 0 };
  if (!result.configured && !opts?.send) return result;
  const householdRows = await db.select({ id: schema.households.id }).from(schema.households);
  const now = opts?.now ?? new Date();
  for (const { id: householdId } of householdRows) {
    result.households++;
    const rows = await loadHouseholdRows(db, householdId);
    const items = collectDuePushItems(rows, now);
    if (items.length === 0) continue;
    const sentKeys = await db
      .select({ itemKey: schema.pushDeliveries.itemKey })
      .from(schema.pushDeliveries)
      .where(eq(schema.pushDeliveries.householdId, householdId));
    const alreadySent = new Set(sentKeys.map((r: any) => r.itemKey));
    const fresh = items.filter((i) => !alreadySent.has(i.key));
    if (fresh.length === 0) continue;
    result.due += fresh.length;
    const subs = await db
      .select({
        id: schema.pushSubscriptions.id,
        accountId: schema.pushSubscriptions.accountId,
        isKid: schema.accounts.isKid,
        endpoint: schema.pushSubscriptions.endpoint,
        p256dh: schema.pushSubscriptions.p256dh,
        auth: schema.pushSubscriptions.auth,
      })
      .from(schema.pushSubscriptions)
      .innerJoin(schema.accounts, eq(schema.accounts.id, schema.pushSubscriptions.accountId))
      .where(eq(schema.accounts.householdId, householdId));
    if (subs.length === 0) continue;
    // Subscriptions pruned mid-sweep (410/404) are skipped for the
    // remaining items instead of being tried — and counted — again.
    const dead = new Set<number>();
    for (const item of fresh) {
      let delivered = 0;
      for (const sub of subs) {
        if (dead.has(sub.id)) continue;
        // Kid Safe View: kids never get bill pushes — a bill is
        // financial, and the kid view hides bills entirely. Their own
        // chore/event/meal pushes still go through.
        if (item.kind === "bill" && sub.isKid === 1) continue;
        try {
          await send(sub, { title: item.title, body: item.body, tag: item.tag });
          delivered++;
        } catch (err: any) {
          if (isGoneError(err)) {
            await db.delete(schema.pushSubscriptions).where(eq(schema.pushSubscriptions.id, sub.id));
            dead.add(sub.id);
            result.pruned++;
          }
          // Transient failure: keep the subscription; no delivery is
          // recorded, so the next sweep retries this item.
        }
      }
      if (delivered > 0) {
        result.sent++;
        await db.insert(schema.pushDeliveries).values({ householdId, itemKey: item.key }).onConflictDoNothing();
      }
    }
  }
  // Stock price reminders ride the same sweep, but only ever push to
  // the account that set them — never the whole household. A failure
  // here must not break the rest of the sweep.
  try {
    await checkStockPriceAlerts(db, send, result);
  } catch (err) {
    console.error("stock alert check failed:", err);
  }
  // Forget old delivery records so the table stays small (a reminder key
  // never recurs, and past-due keys carry the date, so 30 days is plenty).
  await db
    .delete(schema.pushDeliveries)
    .where(lt(schema.pushDeliveries.sentAt, new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)));
  return result;
}
