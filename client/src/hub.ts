import type { ApiResponse } from "./api";
import { api } from "./api";

export type HubData = ApiResponse<typeof api, "getHub">;
export type Member = HubData["members"][number];
export type HubEvent = HubData["events"][number];
export type GoogleCalendarEvent = HubData["googleEvents"][number];
export type GoogleCalendarStatus = HubData["googleCalendar"];
export type Meal = HubData["meals"][number];
export type Chore = HubData["chores"][number];
export type HubList = HubData["lists"][number];
export type Expense = HubData["expenses"][number];
export type Bill = HubData["bills"][number];
export type BillPayment = HubData["billPayments"][number];
export type BillSharePayment = HubData["billSharePayments"][number];
export type CategoryCap = HubData["categoryCaps"][number];
export type Reminder = HubData["reminders"][number];
export type ReminderDismissal = HubData["reminderDismissals"][number];
export type Vehicle = HubData["vehicles"][number];
export type AutoTask = HubData["autoTasks"][number];
export type ReminderItemType = Reminder["itemType"];
export type MealSlot = "breakfast" | "lunch" | "dinner";

export const MEAL_SLOTS: { slot: MealSlot; label: string; time: string }[] = [
  { slot: "breakfast", label: "Breakfast", time: "08:00" },
  { slot: "lunch", label: "Lunch", time: "12:30" },
  { slot: "dinner", label: "Dinner", time: "18:30" },
];

export const PALETTE = [
  { name: "Ember", value: "#F97316" },
  { name: "Teal", value: "#2DD4BF" },
  { name: "Violet", value: "#A78BFA" },
  { name: "Sky", value: "#38BDF8" },
  { name: "Rose", value: "#FB7185" },
  { name: "Lime", value: "#A3E635" },
  { name: "Amber", value: "#FBBF24" },
  { name: "Pink", value: "#F472B6" },
];

export const EXPENSE_CATEGORIES = [
  "Groceries",
  "Dining",
  "Home",
  "Bills",
  "Transport",
  "Fun",
  "Health",
  "Other",
];

const DOW_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DOW_LONG = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const MONTH_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function dateFromKey(key: string): Date {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function toKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayKey(): string {
  return toKey(new Date());
}

/** Home Hub day: today until 9:00 PM, then tomorrow. The Home Hub schedule
    always opens on this day — never on a day tapped in the calendar. */
export function homeDayKey(): string {
  const now = new Date();
  return now.getHours() >= 21 ? addDays(todayKey(), 1) : todayKey();
}

export function addDays(key: string, n: number): string {
  const d = dateFromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
}

/** Monday (YYYY-MM-DD) of the week containing `key`. */
export function mondayOf(key: string): string {
  const d = dateFromKey(key);
  const dow = (d.getDay() + 6) % 7; // Mon=0
  d.setDate(d.getDate() - dow);
  return toKey(d);
}

export function weekKeys(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function dowShort(key: string): string {
  const dow = (dateFromKey(key).getDay() + 6) % 7;
  return DOW_SHORT[dow] ?? "";
}

export function dowLong(key: string): string {
  const dow = (dateFromKey(key).getDay() + 6) % 7;
  return DOW_LONG[dow] ?? "";
}

/** "Monday, November 30, 2026" */
export function formatDayLong(key: string): string {
  const d = dateFromKey(key);
  return `${dowLong(key)}, ${MONTH_LONG[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** "Mon, Nov 30" */
export function formatDayShort(key: string): string {
  const d = dateFromKey(key);
  const mon = (MONTH_LONG[d.getMonth()] ?? "").slice(0, 3);
  return `${dowShort(key)}, ${mon} ${d.getDate()}`;
}

/** "Nov 30 – Dec 6" for a Monday-start week. */
export function formatWeekRange(weekStart: string): string {
  const a = dateFromKey(weekStart);
  const b = dateFromKey(addDays(weekStart, 6));
  const am = (MONTH_LONG[a.getMonth()] ?? "").slice(0, 3);
  const bm = (MONTH_LONG[b.getMonth()] ?? "").slice(0, 3);
  return am === bm
    ? `${am} ${a.getDate()} – ${b.getDate()}`
    : `${am} ${a.getDate()} – ${bm} ${b.getDate()}`;
}

/** "December 2026" for a YYYY-MM month key. */
export function formatMonthLong(monthKey: string): string {
  const [y = 1970, m = 1] = monthKey.split("-").map(Number);
  return `${MONTH_LONG[m - 1] ?? ""} ${y}`;
}

export function monthOf(key: string): string {
  return key.slice(0, 7);
}

export function shiftMonth(monthKey: string, n: number): string {
  const [y = 1970, m = 1] = monthKey.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** "8:00 AM" from "08:00". */
export function formatTime(time: string): string {
  const [hRaw = 0, mRaw = 0] = time.split(":").map(Number);
  const suffix = hRaw >= 12 ? "PM" : "AM";
  const h = hRaw % 12 === 0 ? 12 : hRaw % 12;
  return `${h}:${String(mRaw).padStart(2, "0")} ${suffix}`;
}

/** Always two decimals, e.g. "$3,420.00" — used on the Budget tab cards. */
export function moneyExact(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "$247" when whole dollars, else "$247.50". */
export function money(cents: number): string {
  if (cents % 100 === 0) return `$${(cents / 100).toLocaleString("en-US")}`;
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function relativeDayLabel(key: string): string {
  const t = todayKey();
  if (key === t) return "Today";
  if (key === addDays(t, 1)) return "Tomorrow";
  if (key === addDays(t, -1)) return "Yesterday";
  return formatDayShort(key);
}

/* -------------------- Holidays & daylight saving time -------------------- */
/* US holidays and daylight saving time are computed client-side from
   fixed rules — no feed, no API, no database rows. They show as
   read-only all-day rows on the calendar, never as events: no reminders,
   no push, no Hub News, no Google mirroring, and they never tint a day
   (they are not to-dos). Works for any year the user navigates to. */

export type HolidayKind = "federal" | "fun" | "dst";

export type Holiday = {
  /** YYYY-MM-DD. */
  dateKey: string;
  name: string;
  kind: HolidayKind;
};

/** "Holiday" for federal + fun observances, "Daylight Saving" for DST. */
export function holidayKindLabel(kind: HolidayKind): string {
  return kind === "dst" ? "Daylight Saving" : "Holiday";
}

/** Date of the nth weekday (0 = Sunday) of a month. */
function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): Date {
  const first = new Date(year, month - 1, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return new Date(year, month - 1, 1 + offset + (n - 1) * 7);
}

/** Date of the last weekday (0 = Sunday) of a month. */
function lastWeekdayOfMonth(year: number, month: number, weekday: number): Date {
  const last = new Date(year, month, 0);
  const offset = (last.getDay() - weekday + 7) % 7;
  return new Date(year, month - 1, last.getDate() - offset);
}

/** Easter Sunday by the Anonymous Gregorian computus algorithm. */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = March, 4 = April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** Every US holiday + DST change for a year, in date order. A day can
    carry two (e.g. Juneteenth and Father's Day when June 19 is a
    Sunday), so callers take the whole list for the day. */
export function holidaysForYear(year: number): Holiday[] {
  const thanksgiving = nthWeekdayOfMonth(year, 11, 4, 4); // 4th Thursday Nov
  const fixed = (month: number, day: number): string => toKey(new Date(year, month - 1, day));
  const at = (d: Date): string => toKey(d);
  const list: Holiday[] = [
    { dateKey: fixed(1, 1), name: "New Year's Day", kind: "federal" },
    { dateKey: at(nthWeekdayOfMonth(year, 1, 1, 3)), name: "Martin Luther King Jr. Day", kind: "federal" },
    { dateKey: at(nthWeekdayOfMonth(year, 2, 1, 3)), name: "Presidents Day", kind: "federal" },
    { dateKey: at(lastWeekdayOfMonth(year, 5, 1)), name: "Memorial Day", kind: "federal" },
    { dateKey: fixed(6, 19), name: "Juneteenth", kind: "federal" },
    { dateKey: fixed(7, 4), name: "Independence Day", kind: "federal" },
    { dateKey: at(nthWeekdayOfMonth(year, 9, 1, 1)), name: "Labor Day", kind: "federal" },
    { dateKey: at(nthWeekdayOfMonth(year, 10, 1, 2)), name: "Columbus Day", kind: "federal" },
    { dateKey: fixed(11, 11), name: "Veterans Day", kind: "federal" },
    { dateKey: at(thanksgiving), name: "Thanksgiving Day", kind: "federal" },
    { dateKey: fixed(12, 25), name: "Christmas Day", kind: "federal" },
    { dateKey: fixed(2, 14), name: "Valentine's Day", kind: "fun" },
    { dateKey: fixed(3, 17), name: "St. Patrick's Day", kind: "fun" },
    { dateKey: at(easterSunday(year)), name: "Easter Sunday", kind: "fun" },
    { dateKey: at(nthWeekdayOfMonth(year, 5, 0, 2)), name: "Mother's Day", kind: "fun" },
    { dateKey: at(nthWeekdayOfMonth(year, 6, 0, 3)), name: "Father's Day", kind: "fun" },
    { dateKey: fixed(10, 31), name: "Halloween", kind: "fun" },
    { dateKey: addDays(at(thanksgiving), 1), name: "Black Friday", kind: "fun" },
    { dateKey: fixed(12, 24), name: "Christmas Eve", kind: "fun" },
    { dateKey: fixed(12, 31), name: "New Year's Eve", kind: "fun" },
    { dateKey: at(nthWeekdayOfMonth(year, 3, 0, 2)), name: "Daylight Saving Time Begins", kind: "dst" },
    { dateKey: at(nthWeekdayOfMonth(year, 11, 0, 1)), name: "Daylight Saving Time Ends", kind: "dst" },
  ];
  return list.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

/** Holidays on one day (YYYY-MM-DD) — usually one, sometimes two. */
export function holidaysOnDay(dateKey: string): Holiday[] {
  const year = Number(dateKey.slice(0, 4));
  if (!Number.isInteger(year)) return [];
  return holidaysForYear(year).filter((h) => h.dateKey === dateKey);
}

/* ------------------------------ Bills on dates ----------------------------- */
/* Recurring bills carry a due day of the month (1–31, nullable) and a
   starting month (YYYY-MM, nullable). A bill is due on its due day each
   month from its starting month onward — never before it; in a shorter
   month it lands on the month's last day (a bill due on the 31st is due
   Feb 28/29). Bills with no starting month fall back to the month they
   were added. Bills with no due day have no calendar date and only
   appear in undated lists. */

/**
 * The first month (YYYY-MM) a bill shows up and counts: its chosen
 * starting month, or — for bills added before starting months existed —
 * the month it was created.
 */
export function billStartMonth(bill: Bill): string {
  if (bill.startMonth) return bill.startMonth;
  return monthOf(toKey(new Date(bill.createdAtMs)));
}

/** True when the bill has started by the given YYYY-MM month. */
export function billActiveInMonth(bill: Bill, monthKey: string): boolean {
  return monthKey >= billStartMonth(bill);
}

/** Bills that have started by the given YYYY-MM month. */
export function billsActiveInMonth(bills: Bill[], monthKey: string): Bill[] {
  return bills.filter((b) => billActiveInMonth(b, monthKey));
}

/** The YYYY-MM-DD a bill falls on in the given YYYY-MM month, or null. */
export function billDueKeyForMonth(bill: Bill, monthKey: string): string | null {
  if (bill.dueDay == null) return null;
  if (!billActiveInMonth(bill, monthKey)) return null;
  const [y = 1970, m = 1] = monthKey.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const day = Math.min(bill.dueDay, daysInMonth);
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** How often a bill recurs. Monthly is the old behavior; weekly, every
    2 weeks, and every N days step forward from the anchor. Yearly repeats
    on the same month and day each year. */
export type BillFrequency = "monthly" | "weekly" | "biweekly" | "every_x_days" | "yearly";

export const BILL_FREQUENCIES: { value: BillFrequency; label: string }[] = [
  { value: "monthly", label: "Monthly" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "every_x_days", label: "Every X days" },
  { value: "yearly", label: "Yearly" },
];

/** The bill's frequency, defaulting to monthly for bills saved before
    frequencies existed (and for any unknown value). */
export function billFrequency(bill: Bill): BillFrequency {
  return bill.frequency === "weekly" ||
    bill.frequency === "biweekly" ||
    bill.frequency === "every_x_days" ||
    bill.frequency === "yearly"
    ? bill.frequency
    : "monthly";
}

/** "Weekly", "Every 2 weeks", "Every 10 days", "Yearly", or "Monthly". */
export function billFrequencyLabel(bill: Bill): string {
  const f = billFrequency(bill);
  if (f === "weekly") return "Weekly";
  if (f === "biweekly") return "Every 2 weeks";
  if (f === "every_x_days") return `Every ${bill.frequencyDays ?? "X"} days`;
  if (f === "yearly") return "Yearly";
  return "Monthly";
}

/** Amount suffix for a bill's per-occurrence amount: "/mo", "/wk",
    "/2 wks", "/10 days", or "/yr". */
export function billAmountSuffix(bill: Bill): string {
  const f = billFrequency(bill);
  if (f === "weekly") return "/wk";
  if (f === "biweekly") return "/2 wks";
  if (f === "every_x_days") return `/${bill.frequencyDays ?? "X"} days`;
  if (f === "yearly") return "/yr";
  return "/mo";
}

/** Days between occurrences for non-monthly bills (null = monthly or yearly). */
export function billFrequencyStepDays(bill: Bill): number | null {
  const f = billFrequency(bill);
  if (f === "weekly") return 7;
  if (f === "biweekly") return 14;
  if (f === "every_x_days") {
    const n = bill.frequencyDays ?? 0;
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
  }
  return null;
}

/** The anchor: the bill's due date in its starting month (due day
    clamped to the days in the month). Only dates on or after it count. */
export function billAnchorKey(bill: Bill): string | null {
  return billDueKeyForMonth(bill, billStartMonth(bill));
}

/** A yearly bill's due date in `year`: same month and day as the
    anchor, with Feb 29 falling back to Feb 28 in non-leap years. */
function billYearlyKeyForYear(bill: Bill, year: number): string | null {
  const anchor = billAnchorKey(bill);
  if (!anchor) return null;
  const [, am, ad] = anchor.split("-").map(Number);
  const daysInMonth = new Date(year, am, 0).getDate();
  const day = Math.min(ad, daysInMonth);
  return `${year}-${String(am).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** True when `dateKey` is an occurrence date of the bill. */
export function billOccursOn(bill: Bill, dateKey: string): boolean {
  const anchor = billAnchorKey(bill);
  if (!anchor) return false;
  if (billFrequency(bill) === "yearly") {
    if (dateKey < anchor) return false;
    const [y] = dateKey.split("-").map(Number);
    return billYearlyKeyForYear(bill, y) === dateKey;
  }
  const step = billFrequencyStepDays(bill);
  if (step == null) return billDueKeyForMonth(bill, monthOf(dateKey)) === dateKey;
  if (dateKey < anchor) return false;
  return dayDiff(anchor, dateKey) % step === 0;
}

/** Occurrence dates of a bill in [fromKey, throughKey], oldest first. */
export function billOccurrenceKeysInRange(
  bill: Bill,
  fromKey: string,
  throughKey: string,
  maxCount = 400,
): string[] {
  const anchor = billAnchorKey(bill);
  if (!anchor) return [];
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
  if (fromKey > anchor) k = Math.ceil(dayDiff(anchor, fromKey) / step);
  while (out.length < maxCount) {
    const dk = addDays(anchor, k * step);
    if (dk > throughKey) break;
    out.push(dk);
    k++;
  }
  return out;
}

/** Occurrence dates of a bill inside a YYYY-MM month, in order. */
export function billOccurrenceKeysInMonth(bill: Bill, monthKey: string): string[] {
  const [y, m] = monthKey.split("-").map(Number);
  const start = `${monthKey}-01`;
  const daysInMonth = new Date(y, m, 0).getDate();
  const end = `${monthKey}-${String(daysInMonth).padStart(2, "0")}`;
  return billOccurrenceKeysInRange(bill, start, end);
}

/** Monthly-equivalent amount of one bill for a month: its per-occurrence
    amount times its occurrence count that month. */
export function billMonthlyAmountCents(bill: Bill, monthKey: string): number {
  return bill.amountCents * billOccurrenceKeysInMonth(bill, monthKey).length;
}

/** True when the bill's occurrence on `dueKey` is marked paid — by its
    own payment row, or by a legacy row (no due_key) for that month. */
export function isBillOccurrencePaid(
  payments: BillPayment[],
  billId: number,
  dueKey: string,
): boolean {
  const mk = monthOf(dueKey);
  return payments.some(
    (p) => p.billId === billId && (p.dueKey === dueKey || (p.dueKey == null && p.monthKey === mk)),
  );
}

/** YYYY-MM-DD the bill's occurrence on `dueKey` was marked paid, or
    null when it is unpaid. Legacy rows (no due_key) match by month. */
export function billPaidDate(
  payments: BillPayment[],
  billId: number,
  dueKey: string,
): string | null {
  const mk = monthOf(dueKey);
  const row = payments.find(
    (p) => p.billId === billId && (p.dueKey === dueKey || (p.dueKey == null && p.monthKey === mk)),
  );
  return row?.paidDate ?? null;
}

/** True when the bill shows on `dateKey` as paid — it was marked paid on
    that date. */
export function isBillPaidOnDay(
  payments: BillPayment[],
  billId: number,
  dateKey: string,
): boolean {
  return payments.some((p) => p.billId === billId && p.paidDate === dateKey);
}

/** Bills shown on one specific date: bills with an occurrence that day
    and still unpaid, plus bills marked paid ON that day — a paid bill
    moves off its due date to the date it was paid, so it no longer
    shows on the due date. A bill paid on another day does not show here. */
export function billsShownOnDay(
  bills: Bill[],
  payments: BillPayment[],
  dateKey: string,
): Bill[] {
  return bills.filter((b) => {
    if (b.dueDay == null) return false;
    if (isBillPaidOnDay(payments, b.id, dateKey)) return true;
    if (!billOccursOn(b, dateKey)) return false;
    return !isBillOccurrencePaid(payments, b.id, dateKey);
  });
}

/** One member's share of one bill, in cents. A bill with split rows uses
    them — a member with no row pays 0% of that bill. A bill without split
    rows splits equally among all members (the old behavior). Shared
    expenses still split equally; only bills get a per-bill split. */
export function billShareCents(bill: Bill, memberId: number, memberCount: number): number {
  const splits = bill.splits ?? [];
  if (splits.length > 0) {
    const row = splits.find((s) => s.memberId === memberId);
    return row ? (bill.amountCents * row.percent) / 100 : 0;
  }
  return memberCount > 0 ? bill.amountCents / memberCount : 0;
}

/** Every member's share of one bill, as { memberId, percent, cents } —
    only members with a share above 0. A bill with split rows uses them;
    otherwise the bill splits equally among the given members. */
export function billShares(
  bill: Bill,
  memberIds: number[],
): { memberId: number; percent: number; cents: number }[] {
  const splits = bill.splits ?? [];
  if (splits.length > 0) {
    return splits
      .filter((s) => s.percent > 0)
      .map((s) => ({
        memberId: s.memberId,
        percent: s.percent,
        cents: (bill.amountCents * s.percent) / 100,
      }))
      .sort((a, b) => a.memberId - b.memberId);
  }
  const percents = equalSplitPercents(memberIds.length);
  return memberIds.map((memberId, i) => ({
    memberId,
    percent: percents[i] ?? 0,
    cents: bill.amountCents / memberIds.length,
  }));
}

/** True when this member's share of the bill's occurrence on `dueKey`
    is marked paid. */
export function isBillSharePaid(
  sharePayments: BillSharePayment[],
  billId: number,
  dueKey: string,
  memberId: number,
): boolean {
  const mk = monthOf(dueKey);
  return sharePayments.some(
    (p) =>
      p.billId === billId &&
      p.memberId === memberId &&
      (p.dueKey === dueKey || (p.dueKey == null && p.monthKey === mk)),
  );
}

/** What is still owed on the bill's occurrence on `dueKey`: the full
    amount minus the shares already paid, or 0 when the occurrence is
    marked paid in full. This is computed from the payment rows every
    time — nothing about the amount is stored — so paying drops the
    amount and un-paying (a share, or the whole bill) puts it back. */
export function billRemainingCents(
  bill: Bill,
  payments: BillPayment[],
  sharePayments: BillSharePayment[],
  dueKey: string,
  memberIds: number[],
): number {
  if (isBillOccurrencePaid(payments, bill.id, dueKey)) return 0;
  const paid = billShares(bill, memberIds).reduce(
    (n, s) => n + (isBillSharePaid(sharePayments, bill.id, dueKey, s.memberId) ? s.cents : 0),
    0,
  );
  return Math.max(0, Math.round(bill.amountCents - paid));
}

/** Equal split percentages for n members: as even as possible, with the
    leftover percent going to the first members (e.g. 34/33/33 for 3). */
export function equalSplitPercents(memberCount: number): number[] {
  if (memberCount <= 0) return [];
  const base = Math.floor(100 / memberCount);
  const remainder = 100 - base * memberCount;
  return Array.from({ length: memberCount }, (_, i) => base + (i < remainder ? 1 : 0));
}

/** The next date (on or after `fromKey`) a bill is due, or null if undated. */
export function nextBillDueKey(bill: Bill, fromKey: string): string | null {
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
    // Not started yet: its first due date is in its starting month.
    if (monthOf(fromKey) < startMonth) return billDueKeyForMonth(bill, startMonth);
    const thisMonth = billDueKeyForMonth(bill, monthOf(fromKey));
    if (thisMonth && thisMonth >= fromKey) return thisMonth;
    return billDueKeyForMonth(bill, shiftMonth(monthOf(fromKey), 1));
  }
  if (fromKey <= anchor) return anchor;
  const k = Math.ceil(dayDiff(anchor, fromKey) / step);
  return addDays(anchor, k * step);
}

/** True when this bill's occurrence in `monthKey` (YYYY-MM) is marked paid. */
export function isBillPaid(
  payments: BillPayment[],
  billId: number,
  monthKey: string,
): boolean {
  return payments.some((p) => p.billId === billId && p.monthKey === monthKey);
}

export type BillOccurrence = {
  bill: Bill;
  /** YYYY-MM-DD the occurrence falls due. */
  dueKey: string;
  /** YYYY-MM of the occurrence (the paid-mark key). */
  monthKey: string;
  paid: boolean;
  /** Due date has passed and the occurrence is not marked paid. */
  overdue: boolean;
};

/** The occurrences a day shows for its bills — due-unpaid ones plus ones
    paid that day. A paid occurrence keeps its original due date and its
    own month (for a bill paid late, the paid date can sit in a later
    month than the month it was paid for), so marking it unpaid again
    puts it back on its original date, tinted with its bar. A bill can
    show twice on one day: an occurrence paid that day and a different
    one due that day (e.g. last week's bill paid on the day this week's
    is due). */
export function billOccurrencesOnDay(
  bills: Bill[],
  payments: BillPayment[],
  dateKey: string,
): BillOccurrence[] {
  const today = todayKey();
  const out: BillOccurrence[] = [];
  for (const bill of bills) {
    if (bill.dueDay == null) continue;
    const seen = new Set<string>();
    // An unpaid occurrence due today.
    if (billOccursOn(bill, dateKey) && !isBillOccurrencePaid(payments, bill.id, dateKey)) {
      out.push({
        bill,
        dueKey: dateKey,
        monthKey: monthOf(dateKey),
        paid: false,
        overdue: dateKey < today,
      });
      seen.add(dateKey);
    }
    // Occurrences paid today (any due date) — a paid bill moves here
    // from its due date.
    for (const p of payments) {
      if (p.billId !== bill.id || p.paidDate !== dateKey) continue;
      const dueKey = p.dueKey ?? billDueKeyForMonth(bill, p.monthKey) ?? dateKey;
      if (seen.has(dueKey)) continue;
      seen.add(dueKey);
      out.push({ bill, dueKey, monthKey: p.monthKey, paid: true, overdue: false });
    }
  }
  return out;
}

/**
 * Every unpaid bill occurrence that is due on or before `throughKey` —
 * an unpaid bill stays on the board past its due date until it is
 * marked paid. Paid occurrences drop off, and a bill whose earlier
 * occurrence is still unpaid does not pile up later occurrences here
 * (only its oldest unpaid one is listed). Occurrences are walked from
 * the anchor (cap 400) rather than by month, so weekly bills work.
 */
export function unpaidDueOccurrences(
  bills: Bill[],
  payments: BillPayment[],
  throughKey: string,
): BillOccurrence[] {
  const today = todayKey();
  const out: BillOccurrence[] = [];
  for (const bill of bills) {
    if (bill.dueDay == null) continue;
    const anchor = billAnchorKey(bill);
    if (!anchor || anchor > throughKey) continue;
    let found: BillOccurrence | null = null;
    for (const dueKey of billOccurrenceKeysInRange(bill, anchor, throughKey, 400)) {
      if (isBillOccurrencePaid(payments, bill.id, dueKey)) continue;
      found = {
        bill,
        dueKey,
        monthKey: monthOf(dueKey),
        paid: false,
        overdue: dueKey < today,
      };
      break;
    }
    if (found) out.push(found);
  }
  return out.sort((a, b) => a.dueKey.localeCompare(b.dueKey));
}

/* ------------------------------- Past due -------------------------------- */
/* Everything past its due date and not yet cleared — the same set the
   Home Hub Past Due card lists: unpaid bills past their due day,
   unfinished chores past their due date, and open auto service past its
   due date. Past-due notifications (browser pop-ups and the in-app
   notification banner) are driven from this one list so every surface
   agrees on what counts as past due. */

export type PastDueItem = {
  kind: "bill" | "chore" | "auto";
  kindLabel: string;
  /** Stable per-occurrence key, used to dedupe notifications. */
  key: string;
  title: string;
  /** YYYY-MM-DD the item was due. */
  dueKey: string;
  daysOverdue: number;
};

/** Whole days between a past due date (YYYY-MM-DD) and today (min 1). */
export function daysOverdueCount(dueKey: string, today: string): number {
  const [y1 = 1970, m1 = 1, d1 = 1] = dueKey.split("-").map(Number);
  const [y2 = 1970, m2 = 1, d2 = 1] = today.split("-").map(Number);
  const a = new Date(y1, m1 - 1, d1).getTime();
  const b = new Date(y2, m2 - 1, d2).getTime();
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

export function pastDueItems(data: HubData, throughKey: string = todayKey()): PastDueItem[] {
  const out: PastDueItem[] = [];
  for (const occ of unpaidDueOccurrences(data.bills, data.billPayments, throughKey)) {
    if (!occ.overdue) continue;
    out.push({
      kind: "bill",
      kindLabel: "Bill",
      key: `bill-${occ.bill.id}-${occ.dueKey}`,
      title: occ.bill.name,
      dueKey: occ.dueKey,
      daysOverdue: daysOverdueCount(occ.dueKey, throughKey),
    });
  }
  for (const c of data.chores) {
    if (c.done || c.dueDate >= throughKey) continue;
    out.push({
      kind: "chore",
      kindLabel: "Chore",
      key: `chore-${c.id}-${c.dueDate}`,
      title: c.title,
      dueKey: c.dueDate,
      daysOverdue: daysOverdueCount(c.dueDate, throughKey),
    });
  }
  for (const t of data.autoTasks ?? []) {
    if (t.done || t.dueDate >= throughKey) continue;
    const veh = (data.vehicles ?? []).find((v) => v.id === t.vehicleId);
    out.push({
      kind: "auto",
      kindLabel: "Auto service",
      key: `auto-${t.id}-${t.dueDate}`,
      title: veh ? `${t.title} — ${veh.name}` : t.title,
      dueKey: t.dueDate,
      daysOverdue: daysOverdueCount(t.dueDate, throughKey),
    });
  }
  return out.sort((a, b) => a.dueKey.localeCompare(b.dueKey));
}

/* ---------------------------- Chore recurrence ---------------------------- */
/* A chore can repeat: every day, every week (same weekday), every 2 weeks,
   every month (same day, clamped), every year (same month and day,
   Feb 29 falling back to Feb 28), on chosen days of the week
   (recurrenceDays, comma-separated Mon=0..Sun=6), or every N days.
   Checking a recurring chore off keeps that occurrence in Done and the
   server schedules the next open occurrence. */

export type ChoreRecurrence = Chore["recurrence"];

export const CHORE_RECURRENCE_OPTIONS: { value: ChoreRecurrence; label: string }[] = [
  { value: "none", label: "Doesn't repeat" },
  { value: "daily", label: "Every day" },
  { value: "custom_days", label: "By day of the week" },
  { value: "weekly", label: "Every week" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "monthly", label: "Every month" },
  { value: "every_n_days", label: "Every N days" },
  { value: "yearly", label: "Yearly" },
];

/** Short weekday labels, Mon-first (index 0 = Monday). */
export const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Parse a stored recurrenceDays string ("0,2,4") into weekday indexes. */
export function parseRecurrenceDays(raw: string | null | undefined): number[] {
  return (raw ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

/** Human label for a chore's repeat rule, e.g. "Repeats Mon · Wed · Fri". */
export function choreRecurrenceLabel(c: {
  recurrence: ChoreRecurrence;
  recurrenceDays: string | null;
  recurrenceIntervalDays: number | null;
}): string | null {
  switch (c.recurrence) {
    case "daily":
      return "Repeats daily";
    case "weekly":
      return "Repeats weekly";
    case "biweekly":
      return "Repeats every 2 weeks";
    case "monthly":
      return "Repeats monthly";
    case "yearly":
      return "Repeats yearly";
    case "every_n_days":
      return `Repeats every ${c.recurrenceIntervalDays ?? 2} days`;
    case "custom_days": {
      const days = parseRecurrenceDays(c.recurrenceDays);
      if (days.length === 0) return "Repeats by day";
      if (days.length === 7) return "Repeats daily";
      return `Repeats ${days.map((d) => WEEKDAY_LABELS[d] ?? "").join(" · ")}`;
    }
    default:
      return null;
  }
}

/* ------------------------------- Reminders ------------------------------- */
/* A reminder fires offsetMinutes before its item is due. Due moments are
   local wall-clock: events at their date+time, chores at 9:00 AM on their
   due date, bills at 9:00 AM on their due day, meals at their slot time. */

export const REMINDER_PRESETS: { label: string; minutes: number }[] = [
  { label: "At due time", minutes: 0 },
  { label: "15 min before", minutes: 15 },
  { label: "30 min before", minutes: 30 },
  { label: "1 hour before", minutes: 60 },
  { label: "2 hours before", minutes: 120 },
  { label: "3 hours before", minutes: 180 },
  { label: "1 day before", minutes: 1440 },
  { label: "2 days before", minutes: 2880 },
  { label: "3 days before", minutes: 4320 },
  { label: "1 week before", minutes: 10080 },
];

export function reminderOffsetLabel(minutes: number): string {
  return REMINDER_PRESETS.find((p) => p.minutes === minutes)?.label ?? `${minutes} min before`;
}

export function remindersFor(
  reminders: Reminder[],
  itemType: ReminderItemType,
  itemKey: string,
): Reminder[] {
  return reminders
    .filter((r) => r.itemType === itemType && r.itemKey === itemKey)
    .sort((a, b) => a.offsetMinutes - b.offsetMinutes);
}

function localDateTime(dateKey: string, time: string): Date {
  const [y = 1970, m = 1, d = 1] = dateKey.split("-").map(Number);
  const [hh = 0, mm = 0] = time.split(":").map(Number);
  return new Date(y, m - 1, d, hh, mm);
}

export type ReminderOccurrence = {
  reminder: Reminder;
  itemType: ReminderItemType;
  itemKey: string;
  title: string;
  kindLabel: string;
  dueAt: Date;
  fireAt: Date;
  occurrenceKey: string;
  dismissed: boolean;
  /** fireAt has passed and it has not been dismissed. */
  active: boolean;
};

export function reminderOccurrences(data: HubData, now = new Date()): ReminderOccurrence[] {
  const out: ReminderOccurrence[] = [];
  const dismissed = new Set(data.reminderDismissals.map((d) => `${d.reminderId}:${d.occurrenceKey}`));
  const push = (
    reminder: Reminder,
    title: string,
    kindLabel: string,
    dueAt: Date,
    occurrenceKey: string,
  ) => {
    const fireAt = new Date(dueAt.getTime() - reminder.offsetMinutes * 60_000);
    const isDismissed = dismissed.has(`${reminder.id}:${occurrenceKey}`);
    out.push({
      reminder,
      itemType: reminder.itemType,
      itemKey: reminder.itemKey,
      title,
      kindLabel,
      dueAt,
      fireAt,
      occurrenceKey,
      dismissed: isDismissed,
      active: !isDismissed && fireAt <= now,
    });
  };
  for (const r of data.reminders) {
    if (r.itemType === "event") {
      const ev = data.events.find((e) => String(e.id) === r.itemKey);
      if (!ev) continue;
      // All-day events have no time — the reminder fires at 09:00, the
      // same fixed morning time the push sweep uses.
      const time = ev.allDay || !ev.time ? "09:00" : ev.time;
      // A recurring rule fires once per occurrence, each with its own
      // occurrence key (the occurrence date) so dismissing one week
      // doesn't silence the next. Only occurrences whose reminder is
      // live right now are returned: the fire time has passed, the
      // occurrence is still within the 48-hour lookback the alerts
      // use, and this occurrence wasn't dismissed. The window is
      // anchored on `now` (not the real today) so the function stays
      // deterministic for its callers; it covers the 48-hour lookback
      // plus the longest reminder offset (1 week before).
      const nowKey = toKey(now);
      const fromKey = addDays(nowKey, -3);
      const endKey = addDays(nowKey, 8);
      for (const occDate of eventOccurrenceDates(ev, fromKey, endKey)) {
        const dueAt = localDateTime(occDate, time);
        const fireAt = new Date(dueAt.getTime() - r.offsetMinutes * 60_000);
        if (fireAt > now) continue;
        if (dueAt.getTime() < now.getTime() - 48 * 60 * 60 * 1000) continue;
        if (dismissed.has(`${r.id}:${occDate}`)) continue;
        push(r, ev.title, "Event", dueAt, occDate);
      }
    } else if (r.itemType === "chore") {
      const ch = data.chores.find((c) => String(c.id) === r.itemKey);
      if (ch && !ch.done) push(r, ch.title, "Chore", localDateTime(ch.dueDate, "09:00"), ch.dueDate);
    } else if (r.itemType === "meal") {
      const [date = "", slot = ""] = r.itemKey.split(":");
      const meal = data.meals.find((m) => m.date === date && m.slot === slot);
      if (meal) {
        const meta = MEAL_SLOTS.find((s) => s.slot === meal.slot);
        push(r, `${meta?.label ?? meal.slot}: ${meal.dish}`, "Meal", localDateTime(meal.date, meta?.time ?? "12:00"), r.itemKey);
      }
    } else if (r.itemType === "bill") {
      const bill = data.bills.find((b) => String(b.id) === r.itemKey);
      if (!bill || bill.dueDay == null) continue;
      const today = todayKey();
      const unpaid = unpaidDueOccurrences([bill], data.billPayments, today);
      const occ = unpaid[0] ?? currentBillOccurrence(bill, data.billPayments, today);
      if (!occ) continue;
      // A paid occurrence never rings — it already moved to its paid date.
      if (occ.paid) continue;
      // Same time as the push sweep: the bill's own reminder time,
      // 09:00 for bills saved before the time picker existed. The
      // occurrence key is the due date so each occurrence rings (and
      // dismisses) on its own — a weekly bill rings every week.
      push(r, `Bill due: ${bill.name}`, "Bill", localDateTime(occ.dueKey, bill.reminderTime ?? "09:00"), occ.dueKey);
    }
  }
  return out.sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime());
}

/** "Today 4:30 PM", "Tomorrow 9:00 AM", or "Mon, Dec 7 9:00 AM" */
export function formatDateTime(dt: Date): string {
  const key = toKey(dt);
  const day =
    key === todayKey() ? "Today" : key === addDays(todayKey(), 1) ? "Tomorrow" : formatDayShort(key);
  const hh = dt.getHours();
  const suffix = hh >= 12 ? "PM" : "AM";
  const h = hh % 12 === 0 ? 12 : hh % 12;
  return `${day} ${h}:${String(dt.getMinutes()).padStart(2, "0")} ${suffix}`;
}

/* --------------------------- Auto maintenance --------------------------- */

export function vehicleLabel(v: Vehicle): string {
  const parts = [v.year ? String(v.year) : "", v.make, v.model].filter(Boolean).join(" ");
  return parts ? `${v.name} · ${parts}` : v.name;
}

export function vehicleShortLabel(v: Vehicle): string {
  const parts = [v.year ? String(v.year) : "", v.make, v.model].filter(Boolean).join(" ");
  return parts || v.name;
}

/* ------------------------- Google Calendar events ------------------------ */
/* Imported Google Calendar events are shared with the whole household
   and shown read-only alongside hub events, labeled with the name of
   the account that connected the calendar. The dot/badge color for
   them is Google blue. */
export const GOOGLE_EVENT_COLOR = "#4285F4";

/** Does this imported Google event fall on this day? Timed events
    match their date; all-day events cover date .. endDate - 1, because
    Google's end date is exclusive. */
export function googleEventCoversDay(g: GoogleCalendarEvent, day: string): boolean {
  if (!g.allDay) return g.date === day;
  if (!g.endDate) return g.date === day;
  return g.date <= day && day < g.endDate;
}

export type DisplayEvent =
  | { source: "hub"; key: string; title: string; date: string; time: string | null; colors: string[]; allDay: boolean; event: HubEvent }
  | { source: "google"; key: string; title: string; date: string; time: string | null; colors: string[]; allDay: boolean; googleEvent: GoogleCalendarEvent };

/** Repeat rules for events, mirroring the chore recurrence style:
    a rule is stored once on its start date and expands into virtual
    occurrences. "none" means a one-off event. */
export type EventRepeatPattern = "none" | "daily" | "weekly" | "biweekly" | "monthly" | "yearly";

export const EVENT_REPEAT_OPTIONS: { value: EventRepeatPattern; label: string }[] = [
  { value: "none", label: "Does not repeat" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every 2 weeks" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

/** Whole days between two YYYY-MM-DD keys (UTC math, so DST can't shift it). */
function dayDiff(a: string, b: string): number {
  const [ay = 1970, am = 1, ad = 1] = a.split("-").map(Number);
  const [by = 1970, bm = 1, bd = 1] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** True when `year` is a leap year (for the Feb 29 yearly fallback). */
function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Does this event rule have an occurrence on `day`? Never before its
    start date or after its repeat-until date. Monthly repeats on the
    same day-of-month, so a rule starting on the 31st skips months that
    don't have a 31st. Yearly repeats on the same month and day, with
    Feb 29 falling back to Feb 28 in non-leap years. */
export function eventOccursOnDay(
  ev: { date: string; repeatPattern?: string | null; repeatUntil?: string | null },
  day: string,
): boolean {
  if (day < ev.date) return false;
  if (ev.repeatUntil && day > ev.repeatUntil) return false;
  switch (ev.repeatPattern ?? "none") {
    case "daily":
      return true;
    case "weekly":
      return dateFromKey(day).getDay() === dateFromKey(ev.date).getDay();
    case "biweekly": {
      if (dateFromKey(day).getDay() !== dateFromKey(ev.date).getDay()) return false;
      return Math.floor(dayDiff(ev.date, day) / 7) % 2 === 0;
    }
    case "monthly":
      return dateFromKey(day).getDate() === dateFromKey(ev.date).getDate();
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

/** Every occurrence date of a rule inside [fromKey, toKey]. The caller
    keeps the range short (a few days for reminders); the loop is capped
    so a wide range can't spin. */
export function eventOccurrenceDates(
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
    d = addDays(d, 1);
  }
  return out;
}

/** Human label for an event's repeat rule, e.g. "Repeats weekly". */
export function eventRepeatLabel(ev: { repeatPattern?: string | null }): string | null {
  switch (ev.repeatPattern ?? "none") {
    case "daily":
      return "Repeats daily";
    case "weekly":
      return "Repeats weekly";
    case "biweekly":
      return "Repeats every 2 weeks";
    case "monthly":
      return "Repeats monthly";
    case "yearly":
      return "Repeats yearly";
    default:
      return null;
  }
}

/** Hub + imported Google events for one day, all-day first then by
    time. Recurring hub rules expand into virtual occurrences for the
    requested day, so a weekly event shows on every future week. Used
    everywhere events are DISPLAYED; editing and per-member counts still
    use data.events alone, and reminders expand occurrences in
    reminderOccurrences. */
export function displayEventsOnDay(data: HubData, day: string): DisplayEvent[] {
  const hub: DisplayEvent[] = data.events
    .filter((e) => eventOccursOnDay(e, day))
    .map((event) => {
      // The color comes from the attendees — each person in their own
      // color, in member order — or the household color when nobody is
      // checked (whole household) or every checked person is gone.
      const attendeeColors = data.members
        .filter((m) => event.attendeeIds.includes(m.id))
        .map((m) => m.color);
      // A virtual occurrence (not the rule's start date) gets a
      // day-suffixed key so it never collides with another row; the
      // occurrence itself is the rule, so tapping it edits the series.
      const isStart = event.date === day;
      return {
        source: "hub" as const,
        key: isStart ? `hub-${event.id}` : `hub-${event.id}-${day}`,
        title: event.title,
        date: day,
        time: event.time,
        colors: attendeeColors.length > 0 ? attendeeColors : [data.householdColor],
        allDay: event.allDay,
        event,
      };
    });
  const google: DisplayEvent[] = (data.googleEvents ?? [])
    .filter((g) => googleEventCoversDay(g, day))
    .map((googleEvent) => ({
      source: "google" as const,
      key: `google-${googleEvent.accountId}-${googleEvent.googleId}`,
      title: googleEvent.title,
      date: googleEvent.date,
      time: googleEvent.time,
      colors: [GOOGLE_EVENT_COLOR],
      allDay: googleEvent.allDay,
      googleEvent,
    }));
  const timeOf = (d: DisplayEvent) => (d.allDay ? "" : d.time ?? "");
  return [...hub, ...google].sort(
    (a, b) => timeOf(a).localeCompare(timeOf(b)) || a.title.localeCompare(b.title),
  );
}

/* --------------------------- Home Hub layout --------------------------- */
/* The Home Hub is a stack of cards. Settings lets the household reorder
   them and hide the ones they don't want — the underlying data
   is never deleted, the card just stops showing on the Home Hub and can
   be added back in Settings. Hiding a card also removes its entry
   from the hamburger menu where the card has one (see
   HOME_HUB_SECTION_MENU_TABS). The layout is saved on the server in the
   settings table under `home_hub_layout`. */

export const HOME_HUB_SECTIONS = [
  { id: "weather", title: "Weather", description: "Today's weather for your location" },
  { id: "stocks", title: "My Stocks", description: "Your watched stocks and their price reminders" },
  { id: "hubNews", title: "Hub News", description: "The last 5 things changed in the hub, and who did them" },
  { id: "pastDue", title: "Past Due", description: "Overdue bills, chores, and auto service" },
  { id: "auto", title: "Auto", description: "Your vehicles and the next service due" },
  { id: "week", title: "This Week", description: "Week-at-a-glance strip. Tap a day to see it" },
  { id: "schedule", title: "Schedule", description: "Events, meals, bills, and auto service for the selected day" },
  { id: "meals", title: "Meal Plan", description: "Breakfast, lunch, and dinner for the selected day" },
  { id: "chores", title: "Priority Chores", description: "High-priority and due chores" },
  { id: "bills", title: "Bills Due", description: "Upcoming, due, and overdue recurring bills" },
  { id: "weekAhead", title: "The Week Ahead", description: "Day-by-day summary for the whole week" },
  { id: "listsBudget", title: "Lists & Monthly Budget", description: "Open list items and how much of the budget is spent" },
] as const;

export type HomeHubSectionId = (typeof HOME_HUB_SECTIONS)[number]["id"];

export const DEFAULT_HOME_HUB_ORDER: HomeHubSectionId[] = HOME_HUB_SECTIONS.map(
  (s) => s.id,
) as HomeHubSectionId[];

export function isHomeHubSectionId(v: string): v is HomeHubSectionId {
  return HOME_HUB_SECTIONS.some((s) => s.id === v);
}

/** The display title for a Home Hub section. */
export function homeHubSectionTitle(id: HomeHubSectionId): string {
  return HOME_HUB_SECTIONS.find((s) => s.id === id)?.title ?? id;
}

/** Menu tabs controlled by each Home Hub section: hiding the card hides
    these menu entries too. Sections with an empty list have no menu
    entry — hiding them only hides the card. Home Hub and Settings are
    never hidden, and neither are Calendar and Family, which have no card. */
export const HOME_HUB_SECTION_MENU_TABS: Record<HomeHubSectionId, readonly string[]> = {
  weather: [],
  stocks: [],
  hubNews: [],
  pastDue: [],
  auto: ["auto"],
  week: [],
  schedule: [],
  meals: ["meals"],
  chores: ["chores"],
  bills: [],
  weekAhead: [],
  listsBudget: ["lists", "budget"],
};

/** The menu tab ids hidden when these Home Hub cards are hidden. */
export function menuTabsHiddenBySections(hidden: readonly HomeHubSectionId[]): Set<string> {
  const out = new Set<string>();
  for (const id of hidden) {
    for (const tab of HOME_HUB_SECTION_MENU_TABS[id] ?? []) out.add(tab);
  }
  return out;
}

/** Sanitise a saved order/hidden pair: known ids only, no duplicates,
    and any section missing from the order is appended in default order. */
export function resolveHomeHubLayout(
  orderRaw: readonly string[] | null | undefined,
  hiddenRaw: readonly string[] | null | undefined,
): { order: HomeHubSectionId[]; hidden: HomeHubSectionId[] } {
  const seen = new Set<string>();
  const order: HomeHubSectionId[] = [];
  for (const id of orderRaw ?? []) {
    if (isHomeHubSectionId(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of DEFAULT_HOME_HUB_ORDER) {
    if (!seen.has(id)) order.push(id);
  }
  const hidden: HomeHubSectionId[] = [];
  const hiddenSeen = new Set<string>();
  for (const id of hiddenRaw ?? []) {
    if (isHomeHubSectionId(id) && !hiddenSeen.has(id)) {
      hiddenSeen.add(id);
      hidden.push(id);
    }
  }
  return { order, hidden };
}

export const AUTO_SERVICE_SUGGESTIONS = [
  "Oil Change",
  "Tire Rotation",
  "Brake Inspection",
  "Brake Pads",
  "Air Filter",
  "Cabin Filter",
  "Battery Check",
  "Coolant Flush",
  "Transmission Service",
  "Spark Plugs",
  "Inspection / Emissions",
  "Wheel Alignment",
];

/**
 * The occurrence to surface for a bill around `fromKey`: its oldest unpaid
 * due occurrence if one exists (that is the one blocking the board),
 * otherwise its next upcoming occurrence.
 */
export function currentBillOccurrence(
  bill: Bill,
  payments: BillPayment[],
  fromKey: string,
): BillOccurrence | null {
  const unpaid = unpaidDueOccurrences([bill], payments, fromKey);
  if (unpaid[0]) return unpaid[0];
  const next = nextBillDueKey(bill, fromKey);
  if (!next) return null;
  const mk = monthOf(next);
  return {
    bill,
    dueKey: next,
    monthKey: mk,
    paid: isBillOccurrencePaid(payments, bill.id, next),
    overdue: false,
  };
}
