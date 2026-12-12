import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
useMutation,
useQuery,
useQueryClient,
type UseMutationResult,
} from "@tanstack/react-query";
import { FIELDS } from "./fields";
import {
BACKGROUND_OPTIONS,
applyBackground,
applyTheme,
readThemePreference,
resolveTheme,
saveBackground,
saveThemePreference,
systemPrefersDark,
type BackgroundId,
type ThemePreference,
} from "./theme";
import { useInstallPrompt, type InstallPromptState } from "./installPrompt";

import {
AlertCircle,
ArrowRight,
Bell,
CalendarDays,
Car,
Check,
ChevronDown,
ChevronLeft,
ChevronRight,
  Copy,
Fingerprint,
Flame,
Gauge,
Heart,
Home,
ListChecks,
LogOut,
Mail,
Menu,
Mic,
Moon,
Pencil,
Plus,
Receipt,
RefreshCw,
Repeat,
Settings,
Share2,
ShoppingCart,
Star,
Sun,
Ticket,
Trash2,
TriangleAlert,
UserPlus,
Users,
UtensilsCrossed,
Wallet,
Wrench,
X,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
} from "@simplewebauthn/browser";
import { disablePush, enablePush, getPushSubscription, pushOptedOut, pushSupported } from "./push";
import { SignInGate, type AuthUser } from "./SignIn";
import {
EXPENSE_CATEGORIES,
MEAL_SLOTS,
MONTH_LONG,
PALETTE,
REMINDER_PRESETS,
formatDateTime,
pastDueItems,
reminderOccurrences,
reminderOffsetLabel,
remindersFor,
addDays,
billActiveInMonth,
billAmountSuffix,
billFrequency,
billFrequencyLabel,
billMonthlyAmountCents,
billOccurrenceKeysInMonth,
billRemainingCents,
billShareCents,
billShares,
billStartMonth,
billsActiveInMonth,
billOccurrencesOnDay,
billsShownOnDay,
billPaidDate,
equalSplitPercents,
isBillOccurrencePaid,
isBillPaidOnDay,
isBillSharePaid,
unpaidDueOccurrences,
BILL_FREQUENCIES,
dowLong,
formatDayLong,
formatDayShort,
formatMonthLong,
formatTime,
  formatTimeRange,
formatWeekRange,
holidayKindLabel,
holidaysOnDay,
mondayOf,
money,
moneyExact,
monthOf,
relativeDayLabel,
shiftMonth,
todayKey,
weekKeys,
AUTO_SERVICE_SUGGESTIONS,
CHORE_RECURRENCE_OPTIONS,
EVENT_REPEAT_OPTIONS,
WEEKDAY_LABELS,
choreRecurrenceLabel,
eventRepeatLabel,
parseRecurrenceDays,
displayEventsOnDay,
vehicleLabel,
vehicleShortLabel,
type AutoTask,
type Bill,
type BillFrequency,
type BillOccurrence,
type Chore,
type DisplayEvent,
type Expense,
type EventRepeatPattern,
type GoogleCalendarEvent,
type Holiday,
type HubData,
type HubEvent,
type HubList,
type Meal,
type MealSlot,
type Member,
type ReminderItemType,
type Vehicle,
} from "./hub";
import { LIST_SUGGESTIONS, aisleCategory, aisleRank } from "./listCatalog";
import { parseVoice, voiceSupported, type VoiceDraft } from "./voice";



type Tab = "calendar" | "lists" | "chores" | "meals" | "budget" | "auto" | "settings";

type Sheet =
  | { kind: "event"; event?: HubEvent; date?: string; time?: string }
  | { kind: "chore"; chore?: Chore; date?: string }
  | { kind: "meal"; date: string; slot: MealSlot }
  | { kind: "member"; member?: Member }
  | { kind: "bill"; bill?: Bill }
  | { kind: "expense"; expense?: Expense }
  | { kind: "caps" }
  | { kind: "vehicle"; vehicle?: Vehicle }
  | { kind: "autoTask"; task?: AutoTask; vehicleId?: number; date?: string }
  | { kind: "voice" }
  | null;

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 text-[var(--text)] placeholder:text-[var(--dim)]";
const labelCls = "mb-1 block text-sm font-bold text-[var(--dim)]";

/** Tiny toast: showToast("Saved") from anywhere; ToastHost (rendered
    once at the app root) shows it briefly. One at a time, no stacking. */
function showToast(message: string) {
  window.dispatchEvent(new CustomEvent("hh-toast", { detail: message }));
}

function ToastHost() {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onToast = (e: Event) => {
      const message = (e as CustomEvent<string>).detail;
      if (!message) return;
      setToast({ id: Date.now(), message });
      clearTimeout(timer);
      timer = setTimeout(() => setToast(null), 2200);
    };
    window.addEventListener("hh-toast", onToast);
    return () => {
      window.removeEventListener("hh-toast", onToast);
      clearTimeout(timer);
    };
  }, []);
  if (!toast) return null;
  return (
    <div
      key={toast.id}
      role="status"
      className="hh-toast fixed bottom-24 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--surface-3)] px-4 py-2.5 font-black shadow-xl"
    >
      <Check size={16} strokeWidth={3.5} className="text-teal-400" aria-hidden="true" />
      {toast.message}
    </div>
  );
}

function useHubMutation<TArgs>(
  fn: (args: TArgs) => Promise<unknown>,
  toastMessage?: string | ((args: TArgs) => string | null),
): UseMutationResult<unknown, Error, TArgs> {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_data, args) => {
      qc.invalidateQueries({ queryKey: ["hub"] });
      const message = typeof toastMessage === "function" ? toastMessage(args) : toastMessage;
      if (message) showToast(message);
    },
  });
}

function memberName(members: Member[], id: number | null): Member | undefined {
  return id == null ? undefined : members.find((m) => m.id === id);
}

/** Names of the people checked on an event, in member order. Empty for
    whole-household events. */
function attendeeNames(members: Member[], event: HubEvent): string[] {
  return members.filter((m) => event.attendeeIds.includes(m.id)).map((m) => m.name);
}

/** "50%" for whole numbers, "33.3%" otherwise — for per-person bill shares. */
function pctLabel(value: number): string {
  if (!Number.isFinite(value)) return "0%";
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function Card({
  title,
  actionLabel,
  onAction,
  headerAction,
  children,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Optional node shown at the far right of the title row (e.g. a + button). */
  headerAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-black">{title}</h2>
        {headerAction ?? (actionLabel && onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm font-bold"
          >
            {actionLabel} <ArrowRight size={14} />
          </button>
        ) : null)}
      </div>
      {children}
    </section>
  );
}

function CheckButton({
  done,
  label,
  onToggle,
}: {
  done: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className="grid h-10 w-10 shrink-0 place-items-center"
    >
      <span
        className={`grid h-7 w-7 place-items-center rounded-lg border-2 ${
          done
            ? "hh-check-pop border-[var(--accent)] bg-[var(--accent)] text-white"
            : "border-[var(--dim)] text-transparent"
        }`}
      >
        <Check size={16} strokeWidth={3.5} />
      </span>
    </button>
  );
}

/* --------------------------- Bill occurrences --------------------------- */

const BILL_TEAL = "#2DD4BF";
const AUTO_AMBER = "#FBBF24";

function billOwnerLabel(data: HubData, bill: Bill): string {
  const owner = memberName(data.members, bill.memberId);
  return bill.shared || bill.memberId == null
    ? "Shared split"
    : `Personal · ${owner?.name ?? "Unassigned"}`;
}

/** Who pays a bill, as color segments: shared bills get one segment in
    the household color; personal bills get the owner's color. */
function billPayerSegments(data: HubData, bill: Bill): { color: string; percent: number }[] {
  if (bill.shared) {
    return [{ color: data.householdColor, percent: 100 }];
  }
  const owner = data.members.find((m) => m.id === bill.memberId);
  return [{ color: owner?.color ?? data.householdColor, percent: 100 }];
}

/** A vertical stripe showing who pays a bill, running the full height of
    the row's left edge. Place it as the first child of the row. */
function PayerBar({ bill, data }: { bill: Bill; data: HubData }) {
  const segments = billPayerSegments(data, bill);
  if (segments.length === 0) return null;
  return (
    <span
      className="w-1.5 shrink-0 self-stretch rounded-full"
      style={{ backgroundColor: segments[0].color }}
      aria-hidden="true"
    />
  );
}

/** A vertical bar showing who an event is for: one segment per attendee
    color, stacked top to bottom (whole-household events get one segment
    in the household color; Google events get one in Google blue). Place
    it as the first child of the row so it runs the row's full height. */
function AttendeeBars({ colors }: { colors: string[] }) {
  if (colors.length === 0) return null;
  return (
    <span className="flex w-1.5 shrink-0 flex-col self-stretch overflow-hidden rounded-full" aria-hidden="true">
      {colors.map((c, i) => (
        <span key={i} className="w-full flex-1" style={{ backgroundColor: c }} />
      ))}
    </span>
  );
}

/**
 * A holiday or daylight-saving change as a read-only all-day row. There is
 * no event behind it, so it is not a button and never opens the event
 * sheet — it just labels the day.
 */
function HolidayRow({ holiday }: { holiday: Holiday }) {
  return (
    <li className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
      <CalendarDays size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-bold">{holiday.name}</span>
      </span>
      <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-black text-[var(--dim)]">
        {holidayKindLabel(holiday.kind)}
      </span>
      <span className="shrink-0 font-bold text-[var(--dim)] tnum">All day</span>
    </li>
  );
}

/** Rectangular color swatches for picking a bar color — a person in
    Family, or the household in Settings. */
function ColorSwatchPicker({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (color: string) => void;
  label: string;
}) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="mt-1 flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
        {PALETTE.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            aria-label={c.name}
            title={c.name}
            onClick={() => onChange(c.value)}
            className={`relative grid h-9 w-9 place-items-center rounded-lg border-2 ${
              value === c.value
                ? "scale-110 border-white shadow-lg ring-2 ring-white/70"
                : "border-transparent"
            }`}
            style={{ backgroundColor: c.value }}
          >
            {value === c.value ? (
              <Check
                size={18}
                strokeWidth={3.5}
                className="text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.7)]"
              />
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * One bill occurrence row: tap the bill to edit it; the button on the right
 * marks this occurrence paid (or undoes that). Overdue unpaid
 * occurrences render red and stay listed until marked paid. The amount
 * shown is what is still owed on the occurrence — the full amount minus
 * the shares already paid — except when it is paid in full, when the row
 * shows what was actually paid, so you can see how much you paid. Every
 * total still counts a paid occurrence as $0 — only the row's own number
 * changes. A shared bill split between two or more people also shows
 * each person's share as a small toggle, so one person can mark just
 * their share paid.
 */
function BillOccurrenceRow({
  data,
  occ,
  subline,
  setSheet,
}: {
  data: HubData;
  occ: BillOccurrence;
  subline: string;
  setSheet: (s: Sheet) => void;
}) {
  const markPaid = useHubMutation((args: { billId: number; dueKey: string }) =>
    api.markBillPaid(args),
  );
  const markUnpaid = useHubMutation((args: { billId: number; dueKey: string }) =>
    api.markBillUnpaid(args),
  );
  const markSharePaid = useHubMutation(
    (args: { billId: number; dueKey: string; memberId: number }) =>
      api.markBillSharePaid(args),
  );
  const markShareUnpaid = useHubMutation(
    (args: { billId: number; dueKey: string; memberId: number }) =>
      api.markBillShareUnpaid(args),
  );
  const { bill } = occ;
  const memberIds = data.members.map((m) => m.id);
  const remainingCents = billRemainingCents(
    bill,
    data.billPayments,
    data.billSharePayments,
    occ.dueKey,
    memberIds,
  );
  // A bill paid in full shows what was paid, so you can see how much you
  // paid; a bill still owed (in full or in part) shows the remainder.
  // Totals are computed from the remaining amount elsewhere, so a paid
  // bill still counts $0 toward them.
  const shownCents = occ.paid ? bill.amountCents : remainingCents;
  // Per-member share toggles, only for a shared bill split between two
  // or more people and not yet paid in full — a bill with a single
  // paying share is covered by the Mark paid button alone.
  const shares = !occ.paid && bill.shared ? billShares(bill, memberIds) : [];
  return (
    <li
      className={`flex flex-col gap-2 rounded-2xl px-3 py-2.5 ${
        occ.overdue
          ? "border border-red-500/60 bg-red-500/10"
          : "bg-[var(--surface-2)]"
      }`}
    >
      <div className="flex items-center gap-3">
      {occ.paid ? null : <PayerBar bill={bill} data={data} />}
      <Receipt
        size={16}
        className={`shrink-0 ${occ.overdue ? "text-red-400" : ""}`}
        style={occ.overdue ? undefined : { color: BILL_TEAL }}
        aria-hidden="true"
      />
      <button
        type="button"
        onClick={() => setSheet({ kind: "bill", bill })}
        className="min-w-0 flex-1 text-left"
      >
        <span className="block truncate font-bold">{bill.name}</span>
        <span
          className={`block text-sm font-semibold ${
            occ.overdue ? "font-black text-red-400" : "text-[var(--dim)]"
          }`}
        >
          {subline}
        </span>
      </button>
      <span className="shrink-0 font-black tnum">{moneyExact(shownCents)}</span>
      {occ.paid ? (
        <button
          type="button"
          onClick={() => markUnpaid.mutate({ billId: bill.id, dueKey: occ.dueKey })}
          aria-label={`Mark ${bill.name} for ${formatDayShort(occ.dueKey)} not paid`}
          className="flex shrink-0 items-center gap-1 rounded-full bg-teal-500/15 px-3 py-1.5 text-sm font-black text-teal-400"
        >
          <Check size={14} strokeWidth={3.5} /> Paid
        </button>
      ) : (
        <button
          type="button"
          onClick={() => markPaid.mutate({ billId: bill.id, dueKey: occ.dueKey })}
          aria-label={`Mark ${bill.name} paid`}
          className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-black text-white ${
            occ.overdue ? "bg-red-600" : "bg-[var(--accent)]"
          }`}
        >
          Mark paid
        </button>
      )}
      </div>
      {shares.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-8">
          {shares.map((s) => {
            const member = data.members.find((m) => m.id === s.memberId);
            const firstName = (member?.name ?? "Someone").split(" ")[0];
            const shareCents = Math.round(s.cents);
            const paid = isBillSharePaid(data.billSharePayments, bill.id, occ.dueKey, s.memberId);
            return (
              <button
                key={s.memberId}
                type="button"
                onClick={() =>
                  (paid ? markShareUnpaid : markSharePaid).mutate({
                    billId: bill.id,
                    dueKey: occ.dueKey,
                    memberId: s.memberId,
                  })
                }
                aria-label={
                  paid
                    ? `Mark ${firstName}'s ${moneyExact(shareCents)} share of ${bill.name} not paid`
                    : `Mark ${firstName}'s ${moneyExact(shareCents)} share of ${bill.name} paid`
                }
                className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-black ${
                  paid
                    ? "bg-teal-500/15 text-teal-400"
                    : "bg-[var(--surface-3)] text-[var(--dim)]"
                }`}
              >
                {paid ? <Check size={12} strokeWidth={3.5} /> : null}
                {firstName} · {moneyExact(shareCents)}
              </button>
            );
          })}
        </div>
      ) : null}
    </li>
  );
}

function billDueSubline(data: HubData, occ: BillOccurrence): string {
  if (occ.paid) {
    const paidDate = billPaidDate(data.billPayments, occ.bill.id, occ.dueKey);
    return paidDate ? `Paid ${formatDayShort(paidDate)}` : "Paid";
  }
  if (occ.overdue) return `Overdue — was due ${formatDayShort(occ.dueKey)}`;
  if (occ.dueKey === todayKey()) return "Due today";
  return `Due ${relativeDayLabel(occ.dueKey).toLowerCase()}`;
}

/* ------------------------- Auto tasks on dates -------------------------- */
/* Auto maintenance tasks carry a plain due date, so they sit on the
   calendar (month grid, day detail, Hub week strip and Schedule) exactly
   like chores do: an amber dot on their due day, red once the day has
   passed and the service is still not checked off. */

function autoTaskSubline(data: HubData, t: AutoTask): string {
  const veh = (data.vehicles ?? []).find((v) => v.id === t.vehicleId);
  const today = todayKey();
  const parts: string[] = [];
  if (t.done) {
    parts.push(t.completedDate ? `Done ${formatDayShort(t.completedDate)}` : "Done");
  } else if (t.dueDate < today) {
    const days = daysOverdue(t.dueDate, today);
    parts.push(`Overdue — was due ${formatDayShort(t.dueDate)} · ${days} day${days === 1 ? "" : "s"} overdue`);
  } else if (t.dueDate === today) {
    parts.push("Due today");
  } else if (t.dueDate === addDays(today, 1)) {
    parts.push(`Due tomorrow · ${formatDayShort(t.dueDate)}`);
  } else {
    // relativeDayLabel already carries the date ("Thu, Dec 10").
    parts.push(`Due ${relativeDayLabel(t.dueDate).toLowerCase()}`);
  }
  if (veh) parts.push(veh.name);
  if (t.dueMileage) parts.push(`${t.dueMileage.toLocaleString()} mi`);
  if (t.costCents) parts.push(money(t.costCents));
  return parts.join(" · ");
}

/**
 * One auto service row for calendar-style lists: checkbox checks the
 * service off (or back on), tapping the row opens it for editing.
 * Overdue open services render red and stay listed until checked off.
 */
function AutoTaskRow({
  data,
  task,
  setSheet,
}: {
  data: HubData;
  task: AutoTask;
  setSheet: (s: Sheet) => void;
}) {
  const toggleAuto = useHubMutation(
    (args: { id: number; done: boolean; completedDate: string | null }) =>
      api.toggleAutoTask(args),
  );
  const today = todayKey();
  const overdue = !task.done && task.dueDate < today;
  return (
    <li
      className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${
        overdue
          ? "border border-red-500/60 bg-red-500/10"
          : "bg-[var(--surface-2)]"
      }`}
    >
      <CheckButton
        done={task.done}
        label={`Mark "${task.title}" ${task.done ? "not done" : "done"}`}
        onToggle={() =>
          toggleAuto.mutate({
            id: task.id,
            done: !task.done,
            completedDate: !task.done ? today : null,
          })
        }
      />
      <button
        type="button"
        onClick={() => setSheet({ kind: "autoTask", task })}
        className="min-w-0 flex-1 text-left"
      >
        <span
          className={`block truncate font-bold ${task.done ? "text-[var(--dim)] line-through" : ""}`}
        >
          {task.title}
        </span>
        <span
          className={`block text-sm font-semibold ${
            overdue ? "font-black text-red-400" : "text-[var(--dim)]"
          }`}
        >
          {autoTaskSubline(data, task)}
        </span>
      </button>
      <Wrench
        size={15}
        className={`shrink-0 ${overdue ? "text-red-400" : ""}`}
        style={overdue ? undefined : { color: AUTO_AMBER }}
        aria-hidden="true"
      />
    </li>
  );
}

/* ------------------------------- Reminders ------------------------------- */

async function createStagedReminders(
  itemType: ReminderItemType,
  itemKey: string,
  offsets: number[],
) {
  for (const offsetMinutes of offsets) {
    try {
      await api.addReminder({ itemType, itemKey, offsetMinutes });
    } catch {
      /* a duplicate or maxed-out reminder shouldn't block saving the item */
    }
  }
}

function RemindersFieldUI({
  offsets,
  onAdd,
  onRemove,
  error,
}: {
  offsets: { key: string; minutes: number }[];
  onAdd: (minutes: number) => void;
  onRemove: (key: string) => void;
  error?: string;
}) {
  const [choice, setChoice] = useState("60");
  const available = REMINDER_PRESETS.filter((p) => !offsets.some((o) => o.minutes === p.minutes));
  const maxed = offsets.length >= 3;
  return (
    <div>
      <span className={labelCls}>Reminders — up to 3</span>
      {offsets.length === 0 ? (
        <p className="mb-2 text-sm font-semibold text-[var(--dim)]">
          No reminders yet. Add one and it will pop up when it fires.
        </p>
      ) : (
        <ul className="mb-2 flex flex-wrap gap-2">
          {offsets.map((o) => (
            <li
              key={o.key}
              className="flex items-center gap-1.5 rounded-full bg-[var(--surface-3)] py-1 pr-1.5 pl-3 text-sm font-black"
            >
              <Bell size={13} className="text-[var(--accent)]" />
              {reminderOffsetLabel(o.minutes)}
              <button
                type="button"
                aria-label={`Remove reminder ${reminderOffsetLabel(o.minutes)}`}
                onClick={() => onRemove(o.key)}
                className="grid h-6 w-6 place-items-center rounded-full bg-[var(--surface)]"
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {maxed ? (
        <p className="text-sm font-semibold text-[var(--dim)]">That&apos;s the maximum of 3 reminders for this item.</p>
      ) : (
        <div className="flex gap-2">
          <select
            aria-label="Reminder time — how far before it is due"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            className={inputCls}
          >
            {available.map((p) => (
              <option key={p.minutes} value={p.minutes}>{p.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              const m = Number(choice);
              if (Number.isFinite(m)) onAdd(m);
              const next = available.find((p) => p.minutes !== m && !offsets.some((o) => o.minutes === p.minutes));
              if (next) setChoice(String(next.minutes));
            }}
            className="shrink-0 rounded-xl bg-[var(--surface-3)] px-4 font-black"
          >
            Add
          </button>
        </div>
      )}
      {error ? <p className="mt-2 text-sm font-bold text-red-400">{error}</p> : null}
    </div>
  );
}

function StagedRemindersField({
  value,
  onChange,
}: {
  value: number[];
  onChange: (v: number[]) => void;
}) {
  return (
    <RemindersFieldUI
      offsets={value.map((m) => ({ key: String(m), minutes: m }))}
      onAdd={(m) => onChange([...value, m].sort((a, b) => a - b))}
      onRemove={(key) => onChange(value.filter((m) => String(m) !== key))}
    />
  );
}

function PersistedRemindersField({
  data,
  itemType,
  itemKey,
}: {
  data: HubData;
  itemType: ReminderItemType;
  itemKey: string;
}) {
  const [error, setError] = useState("");
  const qc = useQueryClient();
  const addWithInvalidate = useMutation({
    mutationFn: async (args: Parameters<typeof api.addReminder>[0]) => await api.addReminder(args),
    onSuccess: () => {
      setError("");
      void qc.invalidateQueries({ queryKey: ["hub"] });
    },
    onError: (e) => setError(e.message || "That reminder couldn't be added."),
  });
  const deleteReminder = useHubMutation((args: { id: number }) => api.deleteReminder(args));
  const mine = remindersFor(data.reminders, itemType, itemKey);
  return (
    <RemindersFieldUI
      offsets={mine.map((r) => ({ key: String(r.id), minutes: r.offsetMinutes }))}
      onAdd={(m) => addWithInvalidate.mutate({ itemType, itemKey, offsetMinutes: m })}
      onRemove={(key) => deleteReminder.mutate({ id: Number(key) })}
      error={error}
    />
  );
}

/** Whole days between a past due date (YYYY-MM-DD) and today. */
function daysOverdue(dueKey: string, today: string): number {
  const [y1 = 1970, m1 = 1, d1 = 1] = dueKey.split("-").map(Number);
  const [y2 = 1970, m2 = 1, d2 = 1] = today.split("-").map(Number);
  const a = new Date(y1, m1 - 1, d1).getTime();
  const b = new Date(y2, m2 - 1, d2).getTime();
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

/* ----------------------------- Calendar tab ----------------------------- */

function CalendarTab({
  data,
  selectedDay,
  onSelectDay,
  setSheet,
  isKid,
  quickOpen,
  onQuickAdd,
}: {
  data: HubData;
  selectedDay: string;
  onSelectDay: (d: string) => void;
  setSheet: (s: Sheet) => void;
  /** Kid Safe View: a kid's rows are plain text — no edit forms. */
  isKid: boolean;
  /** Whether the quick-add menu is open (mirrors the header + button). */
  quickOpen: boolean;
  /** Same action as the header + button: toggles the quick-add menu. */
  onQuickAdd: () => void;
}) {
  const [monthKey, setMonthKey] = useState(() => monthOf(todayKey()));
  // The card under the grid shows Upcoming by default; tapping a day swaps
  // it to that day's detail. Leaving the tab unmounts this component, so it
  // defaults back to Upcoming on the next visit.
  const [detailDay, setDetailDay] = useState<string | null>(null);
  // Start point of a touch on the month grid, for swipe-to-change-month.
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const toggleChore = useHubMutation(
    (args: { id: number; done: boolean }) => api.toggleChore(args),
    (args) => (args.done ? "Chore done" : null),
  );
  const today = todayKey();
  const gridStart = mondayOf(`${monthKey}-01`);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  // Only show this month: no next-month days. Drop trailing weeks that fall
  // entirely past the end of the month; days past month-end in the last
  // partial week render as blank cells below.
  const [mYear, mMonth] = monthKey.split("-").map(Number);
  const nextMonthKey =
    mMonth === 12 ? `${mYear + 1}-01` : `${mYear}-${String(mMonth + 1).padStart(2, "0")}`;
  const monthEnd = addDays(`${nextMonthKey}-01`, -1);
  const lastVisibleIdx = cells.reduce((last, d, i) => (d <= monthEnd ? i : last), -1);
  const visibleCells = cells.slice(0, Math.floor(lastVisibleIdx / 7) * 7 + 7);
  // Overdue unpaid bills stay pinned on the calendar until marked paid,
  // even once their due month has rolled off the grid.
  const overdueBills = unpaidDueOccurrences(data.bills, data.billPayments, today).filter(
    (o) => o.overdue,
  );
  // Auto maintenance lives on the calendar by its due date, like chores:
  // every overdue open service is pinned at the top until checked off.
  const autoTasks = data.autoTasks ?? [];
  const overdueAuto = autoTasks
    .filter((t) => !t.done && t.dueDate < today)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  // Everything planned for the selected day, shown when a day is tapped.
  const dayEvents = displayEventsOnDay(data, selectedDay);
  const dayHolidays = holidaysOnDay(selectedDay);
  const dayMeals = data.meals.filter((m) => m.date === selectedDay);
  const dayChores = data.chores.filter((c) => c.dueDate === selectedDay);
  const dayBillOccs: BillOccurrence[] = billOccurrencesOnDay(data.bills, data.billPayments, selectedDay);
  const overdueCarry =
    selectedDay === today ? overdueBills.filter((o) => o.dueKey < today) : [];
  const dayAuto = autoTasks
    .filter((t) => t.dueDate === selectedDay)
    .sort((a, b) => Number(a.done) - Number(b.done) || a.title.localeCompare(b.title));
  const overdueAutoCarry = selectedDay === today ? overdueAuto : [];
  // Upcoming things: the next planned items from today onward, grouped by
  // day — bills due, auto services due, events, meals, and chores. Overdue
  // items live in the sections above, not here.
  const upcomingDays: {
    date: string;
    bills: BillOccurrence[];
    autos: AutoTask[];
    events: DisplayEvent[];
    meals: Meal[];
    chores: Chore[];
    holidays: Holiday[];
  }[] = [];
  for (let i = 0; i < 60 && upcomingDays.length < 10; i++) {
    const d = addDays(today, i);
    const bills: BillOccurrence[] = billOccurrencesOnDay(data.bills, data.billPayments, d);
    const autos = autoTasks
      .filter((t) => t.dueDate === d)
      .sort((a, b) => Number(a.done) - Number(b.done) || a.title.localeCompare(b.title));
    const events = displayEventsOnDay(data, d);
    const meals = data.meals.filter((m) => m.date === d);
    const chores = data.chores.filter((c) => c.dueDate === d);
    const holidays = holidaysOnDay(d);
    if (bills.length + autos.length + events.length + meals.length + chores.length + holidays.length > 0) {
      upcomingDays.push({ date: d, bills, autos, events, meals, chores, holidays });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {detailDay !== null ? (
        <div className="sticky top-[calc(4.0625rem+env(safe-area-inset-top,0px))] z-20">
          <button
            type="button"
            onClick={() => {
              onSelectDay(today);
              setDetailDay(null);
            }}
            className="flex items-center gap-1 rounded-full bg-[var(--accent)] px-4 py-2 text-base font-black text-white shadow-lg"
          >
            <ChevronLeft size={20} strokeWidth={3} /> Upcoming
          </button>
        </div>
      ) : null}
      <h1 className="text-2xl font-black">{formatMonthLong(monthKey)}</h1>

      {overdueBills.length > 0 ? (
        <section className="rounded-3xl border border-red-500/50 bg-[var(--surface)] p-4 sm:p-5">
          <h2 className="mb-1 text-lg font-black text-red-400">Overdue Bills</h2>
          <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
            Past their due date and not marked paid yet. They stay here until they are.
          </p>
          <ul className="flex flex-col gap-2">
            {overdueBills.map((occ) => (
              <BillOccurrenceRow
                key={`cal-overdue-${occ.bill.id}-${occ.monthKey}`}
                data={data}
                occ={occ}
                subline={billDueSubline(data, occ)}
                setSheet={setSheet}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {overdueAuto.length > 0 ? (
        <section className="rounded-3xl border border-red-500/50 bg-[var(--surface)] p-4 sm:p-5">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-black text-red-400">
            <Car size={19} aria-hidden="true" /> Overdue Auto Service
          </h2>
          <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
            Past its due date and not checked off yet. It stays here until it is.
          </p>
          <ul className="flex flex-col gap-2">
            {overdueAuto.map((t) => (
              <AutoTaskRow
                key={`cal-overdue-auto-${t.id}`}
                data={data}
                task={t}
                setSheet={setSheet}
              />
            ))}
          </ul>
        </section>
      ) : null}

      <section
        className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) swipeStart.current = { x: t.clientX, y: t.clientY };
        }}
        onTouchEnd={(e) => {
          const start = swipeStart.current;
          swipeStart.current = null;
          const t = e.changedTouches[0];
          if (!start || !t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          // A mostly-horizontal swipe past ~50px changes the month —
          // left for next, right for previous. Taps and vertical
          // scrolling are untouched.
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
            setMonthKey(shiftMonth(monthKey, dx < 0 ? 1 : -1));
          }
        }}
      >
        <div className="mb-1 grid grid-cols-7 text-center text-xs font-black text-[var(--dim)]">
          {["M", "T", "W", "T", "F", "S", "S"].map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {visibleCells.map((d) => {
            if (d > monthEnd) return <span key={d} />;
            const inMonth = monthOf(d) === monthKey;
            const evs = displayEventsOnDay(data, d);
            const cellBills = billsShownOnDay(data.bills, data.billPayments, d);
            const cellHolidays = holidaysOnDay(d);
            const cellUnpaid = cellBills.filter(
              (b) => !isBillPaidOnDay(data.billPayments, b.id, d),
            );
            // A bill was paid on this day — shown as a teal check on the
            // cell so the paid day is visible in the month view.
            const cellPaid = cellBills.length > cellUnpaid.length;
            const cellOverdue = d < today && cellUnpaid.length > 0;
            const cellAuto = autoTasks.filter((t) => t.dueDate === d);
            const cellAutoOpen = cellAuto.filter((t) => !t.done);
            const cellAutoOverdue = d < today && cellAutoOpen.length > 0;
            const cellChores = data.chores.filter((c) => c.dueDate === d);
            const cellChoresOpen = cellChores.filter((c) => !c.done);
            const cellChoresOverdue = d < today && cellChoresOpen.length > 0;
            const selected = d === selectedDay;
            const isToday = d === today;
            // The amount shown is what is still owed on the day: unpaid
            // bills count what is left after any shares paid, and a bill
            // paid that day counts nothing — paying drops the day's total,
            // un-paying puts it back.
            const shownTotalCents = cellUnpaid.reduce(
              (s, b) =>
                s +
                billRemainingCents(
                  b,
                  data.billPayments,
                  data.billSharePayments,
                  d,
                  data.members.map((m) => m.id),
                ),
              0,
            );
            // A day with anything still to do gets a pale blue tint instead
            // of dots. Paid bills, done chores, and done auto services no
            // longer count, and neither do events whose date has passed —
            // once everything for a day is done or gone, it turns regular
            // again. Unpaid (including overdue) bills and open chores and
            // auto services still count.
            const hasPlans =
              (d >= today && evs.length > 0) ||
              cellUnpaid.length > 0 ||
              cellChoresOpen.length > 0 ||
              cellAutoOpen.length > 0;
            // Anything unpaid or missed — past its date and still open —
            // turns the day red instead of blue.
            const isOverdueDay =
              d < today &&
              (cellUnpaid.length > 0 || cellChoresOpen.length > 0 || cellAutoOpen.length > 0);
            // Little vertical bars under the date, laid out like the old
            // dots were — a centered row of tiny marks, one per person
            // involved that day (bill payers and event attendees, each
            // color once). Paid bills get no payer bar; instead a teal
            // check marks the day a bill was paid.
            const cellColors: string[] = [];
            for (const b of cellUnpaid) {
              for (const s of billPayerSegments(data, b)) {
                if (!cellColors.includes(s.color)) cellColors.push(s.color);
              }
            }
            for (const e of evs) {
              for (const c of e.colors) {
                if (!cellColors.includes(c)) cellColors.push(c);
              }
            }
            return (
              <button
                key={d}
                type="button"
                onClick={() => {
                  onSelectDay(d);
                  setDetailDay(d);
                }}
                aria-label={`${formatDayLong(d)}: ${evs.length} events${cellBills.length > 0 ? `, ${cellBills.length} bill${cellBills.length === 1 ? "" : "s"}${cellOverdue ? " due (overdue)" : cellUnpaid.length === 0 ? " paid" : " due"}` : ""}${cellAuto.length > 0 ? `, ${cellAuto.length} auto service${cellAuto.length === 1 ? "" : "s"} due${cellAutoOverdue ? " (overdue)" : cellAutoOpen.length === 0 ? " (done)" : ""}` : ""}${cellChores.length > 0 ? `, ${cellChores.length} chore${cellChores.length === 1 ? "" : "s"} due${cellChoresOverdue ? " (overdue)" : cellChoresOpen.length === 0 ? " (done)" : ""}` : ""}${cellHolidays.length > 0 ? `, ${cellHolidays.map((h) => h.name).join(", ")}` : ""}`}
                aria-pressed={selected}
                className={`flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl py-1 ${
                  selected
                    ? "bg-[var(--accent)] text-white"
                    : isOverdueDay && inMonth
                      ? "bg-[#fee2e2] text-[#7f1d1d]"
                      : hasPlans && inMonth
                        ? "bg-[#dbeafe] text-[#0c1d38]"
                        : inMonth
                          ? ""
                          : "opacity-35"
                }`}
              >
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-sm font-black tnum ${
                    isToday
                      ? selected
                        ? "border-2 border-white"
                        : "border-2 border-[var(--accent)] text-[var(--accent)]"
                      : ""
                  }`}
                >
                  {Number(d.slice(8, 10))}
                </span>
                {shownTotalCents > 0 ? (
                  <span
                    className={`text-[11px] font-black tnum ${
                      selected
                        ? "text-white"
                        : isOverdueDay && inMonth
                          ? "text-[#7f1d1d]"
                          : hasPlans && inMonth
                            ? "text-[#0c1d38]"
                            : "text-[var(--text)]"
                    }`}
                  >
                    {money(shownTotalCents)}
                  </span>
                ) : null}
                {cellHolidays.length > 0 ? (
                  <span
                    className={`max-w-full truncate px-1 text-center text-[10px] font-bold leading-tight ${
                      selected
                        ? "text-white"
                        : isOverdueDay && inMonth
                          ? "text-[#7f1d1d]"
                          : hasPlans && inMonth
                            ? "text-[#0c1d38]"
                            : "text-[var(--dim)]"
                    }`}
                  >
                    {cellHolidays[0]?.name}
                    {cellHolidays.length > 1 ? ` +${cellHolidays.length - 1}` : ""}
                  </span>
                ) : null}
                {cellPaid || cellColors.length > 0 ? (
                  <span className="flex flex-col items-center gap-0.5" aria-hidden="true">
                    {cellPaid ? (
                      <Check
                        size={10}
                        strokeWidth={4}
                        className={selected ? "text-white" : "text-teal-400"}
                      />
                    ) : null}
                    {cellColors.length > 0 ? (
                      <span className="flex h-2 items-center gap-0.5">
                        {cellColors.map((c) => (
                          <span
                            key={c}
                            className="h-2 w-1 rounded-full"
                            style={{ backgroundColor: c }}
                          />
                        ))}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {detailDay !== null ? (
      <Card
        title={formatDayLong(selectedDay)}
        headerAction={
          /* Kid Safe View: kids can't add anything, so no quick-add. */
          !isKid ? (
            <button
              type="button"
              aria-label="Quick add"
              aria-expanded={quickOpen}
              onClick={onQuickAdd}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"
            >
              <Plus size={22} strokeWidth={3} />
            </button>
          ) : undefined
        }
      >
        <button
          type="button"
          onClick={() => {
            onSelectDay(today);
            setDetailDay(null);
          }}
          className="mb-3 flex items-center gap-1 py-1 pr-2 text-base font-black text-[var(--accent)]"
        >
          <ChevronLeft size={20} strokeWidth={3} /> Upcoming
        </button>
        {dayEvents.length === 0 &&
        dayChores.length === 0 &&
        dayMeals.length === 0 &&
        dayBillOccs.length === 0 &&
        overdueCarry.length === 0 &&
        dayAuto.length === 0 &&
        overdueAutoCarry.length === 0 &&
        dayHolidays.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[var(--dim)]">Nothing planned for this day yet.</p>
            {/* Kid Safe View: kids can't add anything. */}
            {!isKid ? (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setSheet({ kind: "event", date: selectedDay })}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
                >
                  <Plus size={18} strokeWidth={3} /> Add Event
                </button>
                <button
                  type="button"
                  onClick={() => setSheet({ kind: "bill" })}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 font-black"
                >
                  <Receipt size={16} style={{ color: BILL_TEAL }} /> Add Bill
                </button>
                <button
                  type="button"
                  onClick={() => setSheet({ kind: "autoTask", date: selectedDay })}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 font-black"
                >
                  <Wrench size={16} style={{ color: AUTO_AMBER }} /> Add Auto Service
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {overdueCarry.map((occ) => (
              <BillOccurrenceRow
                key={`cal-overdue-bill-${occ.bill.id}-${occ.monthKey}`}
                data={data}
                occ={occ}
                subline={billDueSubline(data, occ)}
                setSheet={setSheet}
              />
            ))}
            {dayBillOccs.map((occ) => (
              <BillOccurrenceRow
                key={`cal-bill-${occ.bill.id}-${occ.monthKey}`}
                data={data}
                occ={occ}
                subline={billDueSubline(data, occ)}
                setSheet={setSheet}
              />
            ))}
            {overdueAutoCarry.map((t) => (
              <AutoTaskRow
                key={`cal-overdue-auto-${t.id}`}
                data={data}
                task={t}
                setSheet={setSheet}
              />
            ))}
            {dayAuto.map((t) => (
              <AutoTaskRow
                key={`cal-auto-${t.id}`}
                data={data}
                task={t}
                setSheet={setSheet}
              />
            ))}
            {dayEvents.map((e) => {
              if (e.source !== "hub") {
                return (
                  <li key={e.key} className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                    <AttendeeBars colors={e.colors} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{e.googleEvent.title}</span>
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-black text-[var(--dim)]">{e.googleEvent.ownerName} (Google)</span>
                    <span className="shrink-0 font-bold text-[var(--dim)] tnum">
                      {e.googleEvent.allDay ? "All day" : formatTimeRange(e.googleEvent.time ?? "", e.googleEvent.endTime)}
                    </span>
                  </li>
                );
              }
              const attendeeLabel =
                e.event.attendeeIds.length === 0
                  ? "household"
                  : data.members
                      .filter((m) => e.event.attendeeIds.includes(m.id))
                      .map((m) => m.name.split(" ")[0])
                      .join(", ") || "household";
              return (
                <li key={e.key}>
                  {isKid ? (
                    <div className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                    <AttendeeBars colors={e.colors} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{e.event.title}</span>
                      <span className="block text-[11px] font-light text-[var(--dim)]">{attendeeLabel}</span>
                    </span>
                    <span className="shrink-0 font-bold text-[var(--dim)] tnum">{e.event.allDay ? "All day" : formatTimeRange(e.event.time ?? "", e.event.endTime)}</span>
                    </div>
                  ) : (
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: "event", event: e.event })}
                    className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-left"
                  >
                    <AttendeeBars colors={e.colors} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{e.event.title}</span>
                      <span className="block text-[11px] font-light text-[var(--dim)]">{attendeeLabel}</span>
                    </span>
                    <span className="shrink-0 font-bold text-[var(--dim)] tnum">{e.event.allDay ? "All day" : formatTimeRange(e.event.time ?? "", e.event.endTime)}</span>
                  </button>
                  )}
                </li>
              );
            })}
            {dayHolidays.map((h) => (
              <HolidayRow key={`h-${h.dateKey}-${h.name}`} holiday={h} />
            ))}
            {selectedDay < today ? null : dayMeals.map((m) => (
              <li key={`m${m.id}`}>
                {isKid ? (
                  <div className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                    <UtensilsCrossed size={15} className="shrink-0 text-[var(--accent)]" />
                    <span className="min-w-0 flex-1 truncate font-bold">
                      {MEAL_SLOTS.find((s) => s.slot === m.slot)?.label}: {m.dish}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: "meal", date: selectedDay, slot: m.slot })}
                    className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-left"
                  >
                    <UtensilsCrossed size={15} className="shrink-0 text-[var(--accent)]" />
                    <span className="min-w-0 flex-1 truncate font-bold">
                      {MEAL_SLOTS.find((s) => s.slot === m.slot)?.label}: {m.dish}
                    </span>
                  </button>
                )}
              </li>
            ))}
            {dayChores.map((c) => {
              const assignee = memberName(data.members, c.assigneeMemberId);
              return (
                <li
                  key={`c${c.id}`}
                  className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"
                >
                  <CheckButton
                    done={c.done}
                    label={`Mark "${c.title}" ${c.done ? "not done" : "done"}`}
                    onToggle={() => toggleChore.mutate({ id: c.id, done: !c.done })}
                  />
                  {isKid ? (
                    <span className={`min-w-0 flex-1 truncate text-left font-bold ${c.done ? "text-[var(--dim)] line-through" : ""}`}>{c.title}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSheet({ kind: "chore", chore: c })}
                      className={`min-w-0 flex-1 truncate text-left font-bold ${c.done ? "text-[var(--dim)] line-through" : ""}`}
                    >
                      {c.title}
                    </button>
                  )}
                  {choreRecurrenceLabel(c) ? (
                    <Repeat size={14} className="shrink-0 text-[var(--dim)]" aria-label={choreRecurrenceLabel(c) ?? "Repeating chore"} />
                  ) : null}
                  <span className="shrink-0 text-sm font-black text-[var(--dim)]">
                    {assignee?.name ?? "Anyone"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      ) : (
      <Card
        title="Upcoming"
        headerAction={
          /* Kid Safe View: kids can't add anything, so no quick-add. */
          !isKid ? (
            <button
              type="button"
              aria-label="Quick add"
              aria-expanded={quickOpen}
              onClick={onQuickAdd}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white"
            >
              <Plus size={22} strokeWidth={3} />
            </button>
          ) : undefined
        }
      >
        {upcomingDays.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[var(--dim)]">Nothing coming up.</p>
            {!isKid ? (
              <button
                type="button"
                onClick={() => setSheet({ kind: "event", date: today })}
                className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
              >
                <Plus size={18} strokeWidth={3} /> Add Event
              </button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {upcomingDays.map((day) => (
              <div key={day.date}>
                <h3 className="mb-2 text-base font-black">
                  {day.date === today
                    ? "Today"
                    : day.date === addDays(today, 1)
                      ? "Tomorrow"
                      : dowLong(day.date)}{" "}
                  <span className="font-bold text-[var(--dim)]">
                    {formatDayShort(day.date).slice(5)}
                  </span>
                </h3>
                <ul className="flex flex-col gap-2">
                  {day.bills.map((occ) => (
                    <BillOccurrenceRow
                      key={`up-bill-${occ.bill.id}-${occ.monthKey}`}
                      data={data}
                      occ={occ}
                      subline={billDueSubline(data, occ)}
                      setSheet={setSheet}
                    />
                  ))}
                  {day.autos.map((t) => (
                    <AutoTaskRow
                      key={`up-auto-${t.id}`}
                      data={data}
                      task={t}
                      setSheet={setSheet}
                    />
                  ))}
                  {day.events.map((e) => {
                    if (e.source !== "hub") {
                      return (
                        <li key={e.key} className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                          <AttendeeBars colors={e.colors} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-bold">{e.googleEvent.title}</span>
                          </span>
                          <span className="shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-black text-[var(--dim)]">{e.googleEvent.ownerName} (Google)</span>
                          <span className="shrink-0 font-bold text-[var(--dim)] tnum">
                            {e.googleEvent.allDay ? "All day" : formatTimeRange(e.googleEvent.time ?? "", e.googleEvent.endTime)}
                          </span>
                        </li>
                      );
                    }
                    const attendeeLabel =
                      e.event.attendeeIds.length === 0
                        ? "household"
                        : data.members
                            .filter((m) => e.event.attendeeIds.includes(m.id))
                            .map((m) => m.name.split(" ")[0])
                            .join(", ") || "household";
                    return (
                      <li key={e.key}>
                        {isKid ? (
                          <div className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                          <AttendeeBars colors={e.colors} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-bold">{e.event.title}</span>
                            <span className="block text-[11px] font-light text-[var(--dim)]">{attendeeLabel}</span>
                          </span>
                          <span className="shrink-0 font-bold text-[var(--dim)] tnum">{e.event.allDay ? "All day" : formatTimeRange(e.event.time ?? "", e.event.endTime)}</span>
                          </div>
                        ) : (
                        <button
                          type="button"
                          onClick={() => setSheet({ kind: "event", event: e.event })}
                          className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-left"
                        >
                          <AttendeeBars colors={e.colors} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-bold">{e.event.title}</span>
                            <span className="block text-[11px] font-light text-[var(--dim)]">{attendeeLabel}</span>
                          </span>
                          <span className="shrink-0 font-bold text-[var(--dim)] tnum">{e.event.allDay ? "All day" : formatTimeRange(e.event.time ?? "", e.event.endTime)}</span>
                        </button>
                        )}
                      </li>
                    );
                  })}
                  {day.meals.map((m) => (
                    <li key={`m${m.id}`}>
                      {isKid ? (
                        <div className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                          <UtensilsCrossed size={15} className="shrink-0 text-[var(--accent)]" />
                          <span className="min-w-0 flex-1 truncate font-bold">
                            {MEAL_SLOTS.find((s) => s.slot === m.slot)?.label}: {m.dish}
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSheet({ kind: "meal", date: day.date, slot: m.slot })}
                          className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-left"
                        >
                          <UtensilsCrossed size={15} className="shrink-0 text-[var(--accent)]" />
                          <span className="min-w-0 flex-1 truncate font-bold">
                            {MEAL_SLOTS.find((s) => s.slot === m.slot)?.label}: {m.dish}
                          </span>
                        </button>
                      )}
                    </li>
                  ))}
                  {day.chores.map((c) => {
                    const assignee = memberName(data.members, c.assigneeMemberId);
                    return (
                      <li
                        key={`c${c.id}`}
                        className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"
                      >
                        <CheckButton
                          done={c.done}
                          label={`Mark "${c.title}" ${c.done ? "not done" : "done"}`}
                          onToggle={() => toggleChore.mutate({ id: c.id, done: !c.done })}
                        />
                        {isKid ? (
                          <span className={`min-w-0 flex-1 truncate text-left font-bold ${c.done ? "text-[var(--dim)] line-through" : ""}`}>{c.title}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setSheet({ kind: "chore", chore: c })}
                            className={`min-w-0 flex-1 truncate text-left font-bold ${c.done ? "text-[var(--dim)] line-through" : ""}`}
                          >
                            {c.title}
                          </button>
                        )}
                        {choreRecurrenceLabel(c) ? (
                          <Repeat size={14} className="shrink-0 text-[var(--dim)]" aria-label={choreRecurrenceLabel(c) ?? "Repeating chore"} />
                        ) : null}
                        <span className="shrink-0 text-sm font-black text-[var(--dim)]">
                          {assignee?.name ?? "Anyone"}
                        </span>
                      </li>
                    );
                  })}
                  {day.holidays.map((h) => (
                    <HolidayRow key={`up-holiday-${h.dateKey}-${h.name}`} holiday={h} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Card>
      )}
    </div>
  );
}

/* ------------------------------- Lists tab ------------------------------ */

function ListCard({
  list,
  history,
}: {
  list: HubList;
  /** Every item the household has put on any list, for suggestions. */
  history: { text: string; category: string | null }[];
}) {
  const [draft, setDraft] = useState("");
  const [draftCategoryId, setDraftCategoryId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [addingCategory, setAddingCategory] = useState(false);
  const [categoryDraft, setCategoryDraft] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [confirmingCategoryId, setConfirmingCategoryId] = useState<number | null>(null);
  const [movingItemId, setMovingItemId] = useState<number | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(new Set());
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  // The add-item row and Add category stay hidden until the + is tapped.
  const [addOpen, setAddOpen] = useState(false);
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const addItem = useHubMutation((args: { listId: number; text: string; categoryId: number | null }) => api.addListItem(args), "Added to list");
  const toggleItem = useHubMutation((args: { id: number; done: boolean }) => api.toggleListItem(args));
  const deleteItem = useHubMutation((args: { id: number }) => api.deleteListItem(args));
  const deleteList = useHubMutation((args: { id: number }) => api.deleteList(args));
  const addCategory = useHubMutation((args: { listId: number; name: string }) => api.addListCategory(args));
  const renameCategory = useHubMutation((args: { id: number; name: string }) => api.renameListCategory(args));
  const deleteCategory = useHubMutation((args: { id: number }) => api.deleteListCategory(args));
  const setItemCategory = useHubMutation((args: { id: number; categoryId: number | null }) => api.setListItemCategory(args));
  const open = list.items.filter((i) => !i.done).length;
  const hasCategories = list.categories.length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) {
      setError("Type an item first.");
      return;
    }
    setError("");
    addItem.mutate(
      { listId: list.id, text: draft.trim(), categoryId: draftCategoryId },
      { onSuccess: () => setDraft("") },
    );
  };

  const submitCategory = (e: FormEvent) => {
    e.preventDefault();
    if (!categoryDraft.trim()) return;
    addCategory.mutate(
      { listId: list.id, name: categoryDraft.trim() },
      {
        onSuccess: () => {
          setCategoryDraft("");
          setAddingCategory(false);
        },
      },
    );
  };

  // Suggestions while typing: the household's own past items first,
  // then the built-in catalog. Items already open on this list and
  // exact matches for what's typed are left out.
  const draftKey = draft.trim().toLowerCase();
  const suggestions = (() => {
    if (!suggestionsOpen || draftKey.length === 0) return [];
    const openTexts = new Set(
      list.items.filter((i) => !i.done).map((i) => i.text.toLowerCase()),
    );
    const seen = new Set<string>();
    const pool: { text: string; category: string | null }[] = [
      ...history,
      ...LIST_SUGGESTIONS,
    ];
    const starts: typeof pool = [];
    const contains: typeof pool = [];
    for (const entry of pool) {
      const key = entry.text.toLowerCase();
      if (seen.has(key) || openTexts.has(key) || key === draftKey) continue;
      if (key.startsWith(draftKey)) {
        seen.add(key);
        starts.push(entry);
      } else if (key.includes(draftKey)) {
        seen.add(key);
        contains.push(entry);
      }
    }
    return [...starts, ...contains].slice(0, 8);
  })();

  const addSuggestion = (entry: { text: string; category: string | null }) => {
    setSuggestionsOpen(false);
    addItem.mutate(
      { listId: list.id, text: entry.text, categoryId: draftCategoryId },
      { onSuccess: () => setDraft("") },
    );
  };

  const itemRow = (i: HubList["items"][number]) => (
    <li key={i.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2">
      <div className="flex items-center gap-3">
        <CheckButton
          done={i.done}
          label={`Mark "${i.text}" ${i.done ? "not bought" : "bought"}`}
          onToggle={() => toggleItem.mutate({ id: i.id, done: !i.done })}
        />
        <button
          type="button"
          onClick={() => setMovingItemId(movingItemId === i.id ? null : i.id)}
          aria-expanded={movingItemId === i.id}
          className={`min-w-0 flex-1 truncate text-left font-bold ${i.done ? "text-[var(--dim)] line-through" : ""}`}
        >
          {i.text}
        </button>
        <button
          type="button"
          aria-label={`Remove item ${i.text}`}
          onClick={() => deleteItem.mutate({ id: i.id })}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)]"
        >
          <X size={16} />
        </button>
      </div>
      {movingItemId === i.id && hasCategories ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-10">
          <span className="text-xs font-black text-[var(--dim)] uppercase">Move to</span>
          <button
            type="button"
            onClick={() => {
              setItemCategory.mutate({ id: i.id, categoryId: null });
              setMovingItemId(null);
            }}
            className={`rounded-full px-2.5 py-1 text-xs font-black ${i.categoryId == null ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)]"}`}
          >
            No category
          </button>
          {list.categories.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setItemCategory.mutate({ id: i.id, categoryId: c.id });
                setMovingItemId(null);
              }}
              className={`rounded-full px-2.5 py-1 text-xs font-black ${i.categoryId === c.id ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)]"}`}
            >
              {c.name}
            </button>
          ))}
        </div>
      ) : null}
    </li>
  );

  // Uncategorized items auto-sort in store-aisle order (no categories
  // created or shown); checked-off items sink to the bottom.
  const uncategorized = list.items
    .filter((i) => i.categoryId == null || !list.categories.some((c) => c.id === i.categoryId))
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      Number(a.item.done) - Number(b.item.done) ||
      aisleRank(a.item.text) - aisleRank(b.item.text) ||
      a.index - b.index,
    )
    .map(({ item }) => item);

  return (
    <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-black">{list.name}</h2>
          <button
            type="button"
            aria-expanded={addOpen}
            aria-label={addOpen ? `Close add item for ${list.name}` : `Add item to ${list.name}`}
            onClick={() => setAddOpen((v) => !v)}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-white"
          >
            {addOpen ? <X size={16} strokeWidth={3} /> : <Plus size={16} strokeWidth={3} />}
          </button>
        </div>
        <div className="flex items-center gap-2">
          {confirming ? (
            <span className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => deleteList.mutate({ id: list.id })}
                className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-black text-white"
              >
                Delete list
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm font-bold"
              >
                Keep
              </button>
            </span>
          ) : (
            <button
              type="button"
              aria-label={`Delete list ${list.name}`}
              onClick={() => setConfirming(true)}
              className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>

      {list.items.length === 0 && !hasCategories ? (
        <div className="mb-3 flex flex-col items-start gap-2">
          <p className="text-[var(--dim)]">This list is empty.</p>
          {!addOpen ? (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
            >
              <Plus size={18} strokeWidth={3} /> Add Item
            </button>
          ) : null}
        </div>
      ) : null}

      {uncategorized.length > 0 ? (
        <div className="mb-3 flex flex-col gap-3">
          {(() => {
            // Auto headers for recognized grocery/household items, in
            // store order. Unrecognized items get no header, so goal
            // lists and the like stay exactly as made.
            const groups: { header: string | null; items: typeof uncategorized }[] = [];
            for (const item of uncategorized) {
              const header = item.done ? null : aisleCategory(item.text);
              const last = groups[groups.length - 1];
              if (last && last.header === header) last.items.push(item);
              else groups.push({ header, items: [item] });
            }
            return groups.map((g, gi) => (
              <div key={gi}>
                {g.header ? (
                  <p className="mb-1.5 text-xs font-black tracking-wide text-[var(--accent)] uppercase">{g.header}</p>
                ) : null}
                <ul className="flex flex-col gap-2">{g.items.map(itemRow)}</ul>
              </div>
            ));
          })()}
        </div>
      ) : null}

      {list.categories.map((c) => {
        const items = list.items.filter((i) => i.categoryId === c.id);
        return (
          <div key={c.id} className="mb-3">
            <div className="mb-2 flex items-center gap-2 rounded-xl bg-[var(--accent)]/15 px-3 py-2">
              {renamingId === c.id ? (
                <form
                  className="flex min-w-0 flex-1 gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!renameDraft.trim()) return;
                    renameCategory.mutate(
                      { id: c.id, name: renameDraft.trim() },
                      { onSuccess: () => setRenamingId(null) },
                    );
                  }}
                >
                  <input
                    aria-label={`Rename category ${c.name}`}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    className={`${inputCls} py-1`}
                    autoFocus
                  />
                  <button type="submit" className="shrink-0 rounded-lg bg-[var(--accent)] px-3 text-sm font-black text-white">
                    Save
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    aria-expanded={!collapsedIds.has(c.id)}
                    aria-label={`${collapsedIds.has(c.id) ? "Expand" : "Collapse"} category ${c.name}`}
                    onClick={() =>
                      setCollapsedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(c.id)) next.delete(c.id);
                        else next.add(c.id);
                        return next;
                      })
                    }
                    className="flex min-w-0 flex-1 items-center gap-1 text-left"
                  >
                    <h3 className="truncate text-sm font-black tracking-wide uppercase">
                      {c.name}
                    </h3>
                    <span className="shrink-0 text-xs font-black text-[var(--dim)]">
                      {items.filter((i) => !i.done).length}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`shrink-0 text-[var(--dim)] transition-transform ${collapsedIds.has(c.id) ? "-rotate-90" : ""}`}
                    />
                  </button>
                  {confirmingCategoryId === c.id ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          deleteCategory.mutate({ id: c.id });
                          setConfirmingCategoryId(null);
                        }}
                        className="rounded-full bg-red-600 px-2.5 py-1 text-xs font-black text-white"
                      >
                        Remove section
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingCategoryId(null)}
                        className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-bold"
                      >
                        Keep
                      </button>
                    </span>
                  ) : (
                    <>
                      {addOpen ? (
                        <>
                      <button
                        type="button"
                        aria-label={`Rename category ${c.name}`}
                        onClick={() => {
                          setRenamingId(c.id);
                          setRenameDraft(c.name);
                        }}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)]"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove category ${c.name}`}
                        onClick={() => setConfirmingCategoryId(c.id)}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)]"
                      >
                        <Trash2 size={14} />
                      </button>
                        </>
                      ) : null}
                    </>
                  )}
                </>
              )}
            </div>
            {collapsedIds.has(c.id) ? null : items.length > 0 ? (
              <ul className="flex flex-col gap-2">{items.map(itemRow)}</ul>
            ) : (
              <p className="px-1 text-sm font-semibold text-[var(--dim)]">Nothing here yet.</p>
            )}
          </div>
        );
      })}

      {addOpen ? (
      <>
      <form onSubmit={submit} className="relative flex gap-2">
        {suggestions.length > 0 ? (
          <ul className="absolute right-0 bottom-full left-0 z-20 mb-2 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl">
            {suggestions.map((entry) => (
              <li key={`${entry.text}-${entry.category ?? ""}`}>
                <button
                  type="button"
                  onClick={() => addSuggestion(entry)}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-[var(--surface-2)]"
                >
                  <span className="min-w-0 flex-1 truncate font-bold">{entry.text}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <input
          {...FIELDS.addListItem.text}
          ref={draftInputRef}
          aria-label={`Add item to ${list.name}`}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setSuggestionsOpen(true);
          }}
          onFocus={() => setSuggestionsOpen(true)}
          onBlur={() => setTimeout(() => setSuggestionsOpen(false), 150)}
          placeholder="Add an item…"
          className={inputCls}
        />
        {hasCategories ? (
          <select
            aria-label="Category for new item"
            value={draftCategoryId ?? ""}
            onChange={(e) => setDraftCategoryId(e.target.value ? Number(e.target.value) : null)}
            className="w-32 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2 font-bold"
          >
            <option value="">No category</option>
            {list.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}
        <button type="submit" className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-black text-white">
          Add
        </button>
      </form>
      {error ? <p className="mt-2 text-sm font-bold text-red-400">{error}</p> : null}

      {addingCategory ? (
        <form onSubmit={submitCategory} className="mt-2 flex gap-2">
          <input
            aria-label={`New category name for ${list.name}`}
            value={categoryDraft}
            onChange={(e) => setCategoryDraft(e.target.value)}
            placeholder="Category name — FOOD, NON FOOD…"
            className={inputCls}
            autoFocus
          />
          <button type="submit" className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-black text-white">
            Add
          </button>
          <button
            type="button"
            onClick={() => setAddingCategory(false)}
            className="shrink-0 rounded-xl bg-[var(--surface-2)] px-3 font-bold"
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAddingCategory(true)}
          className="mt-2 flex items-center gap-1 text-sm font-black text-[var(--accent)]"
        >
          <Plus size={16} strokeWidth={3} /> Add category
        </button>
      )}
      </>
      ) : null}
    </section>
  );
}

function ListsTab({ data }: { data: HubData }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const addList = useHubMutation((args: { name: string }) => api.addList(args));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the list a name first.");
      return;
    }
    setError("");
    addList.mutate({ name: name.trim() }, { onSuccess: () => setName("") });
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-black">Lists</h1>
      <form
        onSubmit={submit}
        className="flex gap-2 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <input
          {...FIELDS.addList.name}
          aria-label="New list name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New list — Groceries, Hardware, Gifts…"
          className={inputCls}
        />
        <button type="submit" className="flex shrink-0 items-center gap-1 rounded-xl bg-[var(--accent)] px-4 font-black text-white">
          <Plus size={18} strokeWidth={3} /> List
        </button>
      </form>
      {error ? <p className="-mt-2 text-sm font-bold text-red-400">{error}</p> : null}
      {data.lists.length === 0 ? (
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
          <ShoppingCart size={36} className="mx-auto text-[var(--accent)]" />
          <h2 className="mt-2 text-lg font-black">No lists yet</h2>
          <p className="mt-1 font-semibold text-[var(--dim)]">
            Name your first list above — Groceries is a good start.
          </p>
        </section>
      ) : (
        data.lists.map((l) => (
          <ListCard
            key={l.id}
            list={l}
            history={data.lists.flatMap((hl) =>
              hl.items.map((i) => ({
                text: i.text,
                category:
                  hl.categories.find((c) => c.id === i.categoryId)?.name ?? null,
              })),
            )}
          />
        ))
      )}
    </div>
  );
}

/* ------------------------------ Chores tab ------------------------------ */

function ChoresTab({
  data,
  setSheet,
  isKid,
  kidMemberId,
}: {
  data: HubData;
  setSheet: (s: Sheet) => void;
  /** Kid Safe View: a kid only checks off their own chores. */
  isKid: boolean;
  /** The family member this kid is linked to; null = not linked yet. */
  kidMemberId: number | null;
}) {
  const [filter, setFilter] = useState<"open" | "all" | "done">("open");
  const toggleChore = useHubMutation(
    (args: { id: number; done: boolean }) => api.toggleChore(args),
    (args) => (args.done ? "Chore done" : null),
  );
  const today = todayKey();
  const weekEnd = addDays(mondayOf(today), 6);

  const visible = data.chores.filter((c) =>
    filter === "all" ? true : filter === "open" ? !c.done : c.done,
  );
  const groups: { title: string; chores: Chore[] }[] = [
    { title: "Overdue", chores: visible.filter((c) => !c.done && c.dueDate < today) },
    { title: "Today", chores: visible.filter((c) => !c.done && c.dueDate === today) },
    {
      title: "This Week",
      chores: visible.filter((c) => !c.done && c.dueDate > today && c.dueDate <= weekEnd),
    },
    { title: "Later", chores: visible.filter((c) => !c.done && c.dueDate > weekEnd) },
    { title: "Done", chores: visible.filter((c) => c.done) },
  ].filter((g) => g.chores.length > 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-black">Chores</h1>
        {/* Kid Safe View: kids can't add chores — only check off their own. */}
        {!isKid ? (
          <button
            type="button"
            onClick={() => setSheet({ kind: "chore" })}
            className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
          >
            <Plus size={18} strokeWidth={3} /> Add Chore
          </button>
        ) : null}
      </div>
      {isKid && kidMemberId == null ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <p className="font-black">Ask a parent to link you</p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            Your login isn&apos;t linked to your name in the family yet, so your chores can&apos;t show up here. A parent can link you in Settings → Who can log in.
          </p>
        </div>
      ) : null}
      <div className="flex gap-2" role="group" aria-label="Filter chores">
        {(["open", "all", "done"] as const).map((f) => (
          <button
            key={f}
            type="button"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-4 py-1.5 font-black capitalize ${
              filter === f ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"
            }`}
          >
            {f}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <p className="text-[var(--dim)]">
          {filter === "done"
            ? "Nothing checked off yet."
            : isKid
              ? "No open chores right now. Nice work!"
              : "No open chores. Add one and assign it to someone in the house."}
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.title}>
            <h2 className="mb-2 text-sm font-black tracking-wide text-[var(--dim)] uppercase">
              {g.title}
            </h2>
            <ul className="flex flex-col gap-2">
              {g.chores.map((c) => {
                const assignee = memberName(data.members, c.assigneeMemberId);
                const overdue = !c.done && c.dueDate < today;
                return (
                  <li
                    key={c.id}
                    className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                  >
                    <CheckButton
                      done={c.done}
                      label={`Mark "${c.title}" ${c.done ? "not done" : "done"}`}
                      onToggle={() => toggleChore.mutate({ id: c.id, done: !c.done })}
                    />
                    {isKid ? (
                      <div className="min-w-0 flex-1 text-left">
                        <span className={`block truncate font-bold ${c.done ? "text-[var(--dim)] line-through" : ""}`}>
                          {c.title}
                        </span>
                        <span className={`block text-sm font-semibold ${overdue ? "text-red-400" : "text-[var(--dim)]"}`}>
                          Due {relativeDayLabel(c.dueDate).toLowerCase()}
                          {c.priority === "high" ? " · High priority" : c.priority === "low" ? " · Low priority" : ""}
                          {choreRecurrenceLabel(c) ? ` · ${choreRecurrenceLabel(c)}` : ""}
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSheet({ kind: "chore", chore: c })}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className={`block truncate font-bold ${c.done ? "text-[var(--dim)] line-through" : ""}`}>
                          {c.title}
                        </span>
                        <span className={`block text-sm font-semibold ${overdue ? "text-red-400" : "text-[var(--dim)]"}`}>
                          Due {relativeDayLabel(c.dueDate).toLowerCase()}
                          {c.priority === "high" ? " · High priority" : c.priority === "low" ? " · Low priority" : ""}
                          {choreRecurrenceLabel(c) ? ` · ${choreRecurrenceLabel(c)}` : ""}
                        </span>
                      </button>
                    )}
                    {c.priority === "high" && !c.done ? (
                      <Flame size={16} className="shrink-0 text-[var(--accent)]" aria-label="High priority" />
                    ) : null}
                    <span className="shrink-0 text-sm font-black text-[var(--dim)]">
                      {assignee?.name ?? "Anyone"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}


/* ------------------------------- Meals tab ------------------------------ */

function MealsTab({
  data,
  weekStart,
  onShiftWeek,
  setSheet,
  isKid,
}: {
  data: HubData;
  weekStart: string;
  onShiftWeek: (dir: number) => void;
  setSheet: (s: Sheet) => void;
  /** Kid Safe View: a kid's meal slots are plain text — no edit form. */
  isKid: boolean;
}) {
  const today = todayKey();
  const days = weekKeys(weekStart);
  // Past days aren't shown — meals can only be planned for today onward.
  const visibleDays = days.filter((d) => d >= today);
  // At the current week there's no earlier week worth showing.
  const atCurrentWeek = weekStart <= mondayOf(today);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-black">Meal Planner</h1>
          <p className="text-[var(--dim)]">Week of {formatWeekRange(weekStart)}</p>
        </div>
        <div className="flex gap-1">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => onShiftWeek(-1)}
            disabled={atCurrentWeek}
            className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)] disabled:opacity-60"
          >
            <ChevronLeft size={18} />
          </button>
          <button
            type="button"
            aria-label="Next week"
            onClick={() => onShiftWeek(1)}
            className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)]"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      {visibleDays.length === 0 ? (
        <p className="text-[var(--dim)]">
          Past days aren&apos;t shown. Tap Next to come back to this week.
        </p>
      ) : null}
      {!isKid && visibleDays.length > 0 && !data.meals.some((m) => visibleDays.includes(m.date)) ? (
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
          <UtensilsCrossed size={36} className="mx-auto text-[var(--accent)]" />
          <h2 className="mt-2 text-lg font-black">No meals planned yet</h2>
          <p className="mt-1 font-semibold text-[var(--dim)]">Start with tonight&apos;s dinner.</p>
          <button
            type="button"
            onClick={() => setSheet({ kind: "meal", date: today, slot: "dinner" })}
            className="mx-auto mt-4 flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 font-black text-white"
          >
            <Plus size={18} strokeWidth={3} /> Plan Dinner
          </button>
        </section>
      ) : null}
      {visibleDays.map((d) => {
        const dayMeals = data.meals.filter((m) => m.date === d);
        return (
          <section
            key={d}
            className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
          >
            <h2 className="mb-3 text-lg font-black">
              {dowLong(d)}{" "}
              <span className="font-bold text-[var(--dim)]">{formatDayShort(d).slice(5)}</span>
              {d === today ? (
                <span className="ml-2 rounded-full bg-[var(--accent)] px-2 py-0.5 align-middle text-xs font-black text-white">
                  Today
                </span>
              ) : null}
            </h2>
            <ul className="flex flex-col gap-2">
              {MEAL_SLOTS.map(({ slot, label }) => {
                const meal = dayMeals.find((m) => m.slot === slot);
                const inner = (
                  <>
                    <span className="w-20 shrink-0 font-bold text-[var(--dim)]">{label}</span>
                    <span className={`min-w-0 flex-1 truncate text-right font-bold ${meal ? "" : "text-[var(--dim)]"}`}>
                      {meal ? meal.dish : "Not planned"}
                    </span>
                    {!isKid ? <Plus size={16} className="shrink-0 text-[var(--dim)]" /> : null}
                  </>
                );
                return (
                  <li key={slot}>
                    {isKid ? (
                      <div className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">{inner}</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSheet({ kind: "meal", date: d, slot })}
                        className="flex w-full items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-left"
                      >
                        {inner}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/* ------------------------------ Budget tab ------------------------------ */

function BudgetTab({
  data,
  setSheet,
}: {
  data: HubData;
  setSheet: (s: Sheet) => void;
}) {
  const [monthKey, setMonthKey] = useState(() => monthOf(todayKey()));
  const [budgetDraft, setBudgetDraft] = useState("");
  const [budgetError, setBudgetError] = useState("");
  const deleteExpense = useHubMutation((args: { id: number }) => api.deleteExpense(args));
  const deleteBill = useHubMutation((args: { id: number }) => api.deleteBill(args));
  const markBillPaid = useHubMutation(
    (args: { billId: number; dueKey: string }) => api.markBillPaid(args),
    "Bill marked paid",
  );
  const markBillUnpaid = useHubMutation((args: { billId: number; dueKey: string }) =>
    api.markBillUnpaid(args),
  );
  const setBudget = useHubMutation((args: { amountCents: number }) => api.setMonthlyBudget(args));

  const monthExpenses = data.expenses.filter((e) => monthOf(e.date) === monthKey);
  const spent = monthExpenses.reduce((n, e) => n + e.amountCents, 0);
  const budget = data.monthlyBudgetCents;
  const remaining = budget != null ? budget - spent : null;
  const pct = budget && budget > 0 ? Math.min(100, Math.round((spent / budget) * 100)) : 0;

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of monthExpenses) map.set(e.category, (map.get(e.category) ?? 0) + e.amountCents);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [monthExpenses]);
  const capFor = (cat: string) => data.categoryCaps.find((c) => c.category === cat)?.capCents;

  // Per-person responsibility: personal amounts count in full for their
  // person; shared expenses split equally, but shared bills use each
  // bill's own split when it has one (a member with no row on a split
  // bill pays 0% of it) and split equally otherwise. Bills only count
  // in months on or after their starting month.
  const activeBills = billsActiveInMonth(data.bills, monthKey);
  const memberCount = data.members.length;
  const sharedExpenseTotal = monthExpenses
    .filter((e) => e.shared || e.memberId == null)
    .reduce((n, e) => n + e.amountCents, 0);
  const sharedBills = activeBills.filter((b) => b.shared || b.memberId == null);
  // Each bill counts its occurrences in the month times its amount, so
  // a weekly bill counts about four times its amount, not once.
  const sharedBillTotal = sharedBills.reduce((n, b) => n + billMonthlyAmountCents(b, monthKey), 0);
  const billsMonthlyTotal = activeBills.reduce((n, b) => n + billMonthlyAmountCents(b, monthKey), 0);
  // Equal share of the shared bills alone (e.g. 50% each for a couple).
  const sharedBillsPct = memberCount > 0 ? 100 / memberCount : 0;
  const responsibility = data.members.map((m) => {
    const personalExpenses = monthExpenses
      .filter((e) => !e.shared && e.memberId === m.id)
      .reduce((n, e) => n + e.amountCents, 0);
    const expensesShare =
      personalExpenses + (memberCount > 0 ? sharedExpenseTotal / memberCount : 0);
    const personalBills = activeBills
      .filter((b) => !b.shared && b.memberId === m.id)
      .reduce((n, b) => n + billMonthlyAmountCents(b, monthKey), 0);
    // This member's share of the shared bills, bill by bill — each
    // bill's share times its occurrence count in the month.
    const sharedSplit = sharedBills.reduce(
      (n, b) =>
        n + billShareCents(b, m.id, memberCount) * billOccurrenceKeysInMonth(b, monthKey).length,
      0,
    );
    const billsSpend = personalBills + sharedSplit;
    // Percentage of shared bills only: this person's shared split divided
    // by the total shared bills for the month. Personal bills are excluded,
    // so with $1,500 shared rent split equally both people show 50% even
    // if one also has a personal bill. Falls back to the equal split when
    // there are no shared bills yet, so a couple still sees 50% / 50%.
    const billsSharePct =
      sharedBillTotal > 0 ? (sharedSplit / sharedBillTotal) * 100 : sharedBillsPct;
    return {
      member: m,
      expensesShare,
      personalBills,
      sharedSplit,
      billsSpend,
      billsSharePct,
      sharedBillsPct,
      total: expensesShare + billsSpend,
    };
  });

  const submitBudget = (e: FormEvent) => {
    e.preventDefault();
    const dollars = Number.parseFloat(budgetDraft);
    if (!Number.isFinite(dollars) || dollars < 0) {
      setBudgetError("Enter a budget of $0 or more.");
      return;
    }
    setBudgetError("");
    setBudget.mutate(
      { amountCents: Math.round(dollars * 100) },
      { onSuccess: () => setBudgetDraft("") },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <h1 className="text-2xl font-black">Budget</h1>
          <div className="flex shrink-0 gap-1 pt-1">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setMonthKey(shiftMonth(monthKey, -1))}
              className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)]"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setMonthKey(shiftMonth(monthKey, 1))}
              className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)]"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
        <p className="mt-1 text-[var(--dim)]">
          Track monthly caps, shared bills, and per-person responsibility
        </p>
        <p className="mt-1 text-sm font-bold text-[var(--dim)]">{formatMonthLong(monthKey)}</p>
        <button
          type="button"
          onClick={() => setSheet({ kind: "caps" })}
          className="mt-3 rounded-full bg-[var(--surface-2)] px-4 py-2 font-black"
        >
          Edit Category Caps
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-semibold text-[var(--dim)]">Monthly Budget</p>
          <p className="mt-1 text-2xl font-black tnum">
            {budget != null ? moneyExact(budget) : "Not set"}
          </p>
          {budget ? (
            <div
              className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface-3)]"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Monthly budget used"
            >
              <div
                className={`h-full rounded-full ${spent > budget ? "bg-red-500" : "bg-[var(--accent)]"}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          ) : null}
        </section>
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-semibold text-[var(--dim)]">Total Spent</p>
          <p className="mt-1 text-2xl font-black text-[var(--accent)] tnum">{moneyExact(spent)}</p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            {billsMonthlyTotal > 0
              ? `Plus ${moneyExact(billsMonthlyTotal)} in monthly bills`
              : "Expenses recorded this month"}
          </p>
        </section>
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-semibold text-[var(--dim)]">Remaining</p>
          <p
            className={`mt-1 text-2xl font-black tnum ${
              remaining != null && remaining < 0 ? "text-red-400" : "text-teal-400"
            }`}
          >
            {remaining != null ? moneyExact(remaining) : "—"}
          </p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            {budget == null
              ? "Set a budget below to see what's left"
              : remaining != null && remaining < 0
                ? "Over budget this month"
                : "Left to spend this month"}
          </p>
        </section>
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-semibold text-[var(--dim)]">Monthly Budget Target</p>
          <form onSubmit={submitBudget} className="mt-2 flex gap-2">
            <input
              aria-label="Monthly budget in dollars"
              inputMode="decimal"
              value={budgetDraft}
              onChange={(e) => setBudgetDraft(e.target.value)}
              placeholder={budget ? (budget / 100).toFixed(2) : "e.g. 3420"}
              className={inputCls}
            />
            <button
              type="submit"
              className="shrink-0 rounded-xl bg-[var(--accent)] px-3 font-black text-white"
            >
              {budget ? "Update" : "Set"}
            </button>
          </form>
          {budgetError ? (
            <p className="mt-2 text-sm font-bold text-red-400">{budgetError}</p>
          ) : null}
        </section>
      </div>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="text-lg font-black">Monthly Responsibility by Person</h2>
          <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-center text-xs leading-tight font-black text-[var(--dim)]">
            Includes Shared
            <br />
            Split
          </span>
        </div>
        {data.members.length === 0 ? (
          <p className="text-[var(--dim)]">
            Add family members in Settings and each person&apos;s percentage of shared
            bills will show up here.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {responsibility.map((r) => (
              <li
                key={r.member.id}
                className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-4"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-lg font-black">{r.member.name}</span>
                  <span className="shrink-0 font-black text-[var(--dim)] tnum">
                    Total: {moneyExact(Math.round(r.total))}/mo
                  </span>
                </div>
                <p className="mt-1 font-semibold text-[var(--dim)] tnum">
                  Pays {pctLabel(r.billsSharePct)} of shared bills
                </p>
                <div
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]"
                  role="progressbar"
                  aria-valuenow={Math.round(r.billsSharePct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${r.member.name} pays ${pctLabel(r.billsSharePct)} of shared bills`}
                >
                  <div
                    className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${Math.min(100, Math.max(0, r.billsSharePct))}%` }}
                  />
                </div>
                <div className="mt-3 rounded-2xl border border-teal-500/40 bg-teal-500/10 p-4">
                  <p className="text-sm font-black tracking-wide text-teal-400 uppercase">
                    Monthly Bills Spend
                  </p>
                  <p className="mt-1 text-2xl font-black tnum">
                    {moneyExact(Math.round(r.billsSpend))} / mo
                  </p>
                  <p className="mt-1 font-semibold text-[var(--dim)] tnum">
                    {moneyExact(r.personalBills)} personal + {moneyExact(Math.round(r.sharedSplit))}{" "}
                    shared split
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-black">Recurring Bills</h2>
          <button
            type="button"
            onClick={() => setSheet({ kind: "bill" })}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
          >
            <Plus size={18} strokeWidth={3} /> Add Bill
          </button>
        </div>
        {data.bills.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[var(--dim)]">No recurring bills yet.</p>
            <button
              type="button"
              onClick={() => setSheet({ kind: "bill" })}
              className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
            >
              <Plus size={18} strokeWidth={3} /> Add Bill
            </button>
          </div>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {data.bills.map((b) => {
                const owner = memberName(data.members, b.memberId);
                // Occurrences in the viewed month: "Paid" only when every
                // one of them is paid; "Mark paid" pays the oldest unpaid
                // one; tapping "Paid" undoes the latest paid one. Bills
                // with no occurrence this month get no paid button.
                const occKeys = billOccurrenceKeysInMonth(b, monthKey);
                const unpaidKeys = occKeys.filter(
                  (k) => !isBillOccurrencePaid(data.billPayments, b.id, k),
                );
                const paidKeys = occKeys.filter((k) =>
                  isBillOccurrencePaid(data.billPayments, b.id, k),
                );
                const paidThisMonth = occKeys.length > 0 && unpaidKeys.length === 0;
                const startsThisMonth = billStartMonth(b);
                const notStarted = !billActiveInMonth(b, monthKey);
                return (
                  <li
                    key={b.id}
                    className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"
                  >
                    <PayerBar bill={b} data={data} />
                    <button
                      type="button"
                      onClick={() => setSheet({ kind: "bill", bill: b })}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block truncate font-bold">{b.name}</span>
                    </button>
                    <span className="shrink-0 text-right">
                      <span className="block font-black tnum">{moneyExact(b.amountCents)}{billAmountSuffix(b)}</span>
                      {b.dueDay ? (
                        <span className="block text-sm font-semibold text-[var(--dim)]">
                          Due day {b.dueDay}
                        </span>
                      ) : null}
                    </span>
                    {notStarted ? (
                      <span className="shrink-0 rounded-full bg-[var(--surface-3)] px-3 py-1.5 text-sm font-black text-[var(--dim)]">
                        Starts {formatMonthLong(startsThisMonth)}
                      </span>
                    ) : paidThisMonth ? (
                      <button
                        type="button"
                        onClick={() =>
                          markBillUnpaid.mutate({
                            billId: b.id,
                            dueKey: paidKeys[paidKeys.length - 1],
                          })
                        }
                        aria-label={`Mark ${b.name} not paid for ${formatDayShort(paidKeys[paidKeys.length - 1])}`}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-teal-500/15 px-3 py-1.5 text-sm font-black text-teal-400"
                      >
                        <Check size={14} strokeWidth={3.5} /> Paid
                      </button>
                    ) : unpaidKeys.length > 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          markBillPaid.mutate({ billId: b.id, dueKey: unpaidKeys[0] })
                        }
                        aria-label={`Mark ${b.name} paid for ${formatDayShort(unpaidKeys[0])}`}
                        className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-black text-white"
                      >
                        Mark paid
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Delete bill ${b.name}`}
                      onClick={() => deleteBill.mutate({ id: b.id })}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 font-semibold text-[var(--dim)] tnum">
              Total bills for {formatMonthLong(monthKey)}: {moneyExact(billsMonthlyTotal)}/mo ·
              Shared: {moneyExact(sharedBillTotal)}/mo
              {activeBills.length < data.bills.length
                ? ` · ${data.bills.length - activeBills.length} bill${data.bills.length - activeBills.length === 1 ? "" : "s"} not started yet this month`
                : ""}
            </p>
          </>
        )}
      </section>

      {byCategory.length > 0 || data.categoryCaps.length > 0 ? (
        <Card title="Category Caps">
          <ul className="flex flex-col gap-3">
            {EXPENSE_CATEGORIES.map((cat) => {
              const catSpent = byCategory.find(([c]) => c === cat)?.[1] ?? 0;
              const cap = capFor(cat);
              if (cap == null && catSpent === 0) return null;
              const capPct =
                cap && cap > 0 ? Math.min(100, Math.round((catSpent / cap) * 100)) : 0;
              return (
                <li key={cat}>
                  <div className="mb-1 flex items-baseline justify-between gap-2">
                    <span className="font-bold">{cat}</span>
                    <span className="font-black tnum">
                      {moneyExact(catSpent)}
                      {cap != null ? (
                        <span className="text-[var(--dim)]"> / {moneyExact(cap)} cap</span>
                      ) : null}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-3)]">
                    <div
                      className={`h-full rounded-full ${
                        cap != null && catSpent > cap ? "bg-red-500" : "bg-[var(--accent)]"
                      }`}
                      style={{
                        width: `${cap != null ? capPct : 100}%`,
                      }}
                    />
                  </div>
                  {cap != null && catSpent > cap ? (
                    <p className="mt-1 text-sm font-bold text-red-400">
                      {moneyExact(catSpent - cap)} over cap
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            onClick={() => setSheet({ kind: "caps" })}
            className="mt-3 rounded-full bg-[var(--surface-2)] px-4 py-2 font-black"
          >
            Edit Category Caps
          </button>
        </Card>
      ) : null}

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-lg font-black">Expenses</h2>
          <button
            type="button"
            onClick={() => setSheet({ kind: "expense" })}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
          >
            <Plus size={18} strokeWidth={3} /> Add Expense
          </button>
        </div>
        {monthExpenses.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-[var(--dim)]">No expenses recorded for this month.</p>
            <button
              type="button"
              onClick={() => setSheet({ kind: "expense" })}
              className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white"
            >
              <Plus size={18} strokeWidth={3} /> Add Expense
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {[...monthExpenses].reverse().map((e: Expense) => {
              const owner = memberName(data.members, e.memberId);
              return (
                <li
                  key={e.id}
                  className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => setSheet({ kind: "expense", expense: e })}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate font-bold">{e.label}</span>
                    <span className="block text-sm font-semibold text-[var(--dim)]">
                      {e.category} · {formatDayShort(e.date)} ·{" "}
                      {e.shared
                        ? "Shared split"
                        : owner
                          ? owner.name
                          : "Shared (unassigned)"}
                    </span>
                  </button>
                  <span className="shrink-0 font-black tnum">{money(e.amountCents)}</span>
                  <button
                    type="button"
                    aria-label={`Delete expense ${e.label}`}
                    onClick={() => deleteExpense.mutate({ id: e.id })}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)]"
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}


/* --------------------------- Auto Maintenance tab --------------------------- */

function AutoTab({
  data,
  setSheet,
}: {
  data: HubData;
  setSheet: (s: Sheet) => void;
}) {
  const [filter, setFilter] = useState<"open" | "all" | "done">("open");
  const toggleAuto = useHubMutation((args: { id: number; done: boolean; completedDate: string | null }) => api.toggleAutoTask(args));
  const deleteVehicle = useHubMutation((args: { id: number }) => api.deleteVehicle(args));
  const [confirmDeleteVehicle, setConfirmDeleteVehicle] = useState<number | null>(null);
  const today = todayKey();
  const vehicles = data.vehicles ?? [];
  const tasks = data.autoTasks ?? [];
  const visible = tasks.filter((t) => (filter === "all" ? true : filter === "open" ? !t.done : t.done));
  const groups: { title: string; tasks: AutoTask[] }[] = [
    { title: "Overdue", tasks: visible.filter((t) => !t.done && t.dueDate < today) },
    { title: "Due Today", tasks: visible.filter((t) => !t.done && t.dueDate === today) },
    { title: "Upcoming", tasks: visible.filter((t) => !t.done && t.dueDate > today) },
    { title: "Completed", tasks: visible.filter((t) => t.done) },
  ].filter((g) => g.tasks.length > 0);
  const totalCost = tasks.filter((t) => t.done && t.costCents).reduce((n, t) => n + (t.costCents ?? 0), 0);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-2xl font-black">Auto</h1>
            <p className="mt-1 text-[var(--dim)]">Oil, tires, brakes, inspections. Keep every vehicle on schedule</p>
          </div>
          <button type="button" onClick={() => setSheet({ kind: "vehicle" })} className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-4 py-2 font-black">
            <Car size={16} /> Add Vehicle
          </button>
        </div>
        <button type="button" onClick={() => setSheet({ kind: "autoTask" })} disabled={vehicles.length === 0} className="mt-3 flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white disabled:opacity-50">
          <Plus size={18} strokeWidth={3} /> Add Service
        </button>
        {vehicles.length === 0 ? <p className="mt-2 text-sm font-semibold text-[var(--dim)]">Add a vehicle first, then you can schedule service for it.</p> : null}
      </div>

      {vehicles.length > 0 ? (
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <h2 className="mb-3 text-lg font-black">Your Vehicles</h2>
          <ul className="flex flex-col gap-2">
            {vehicles.map((v) => {
              const vTasks = tasks.filter((t) => t.vehicleId === v.id);
              const openCount = vTasks.filter((t) => !t.done).length;
              const next = vTasks.filter((t) => !t.done).sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
              return (
                <li key={v.id} className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--surface-3)]"><Car size={20} className="text-[var(--accent)]" /></span>
                  <button type="button" onClick={() => setSheet({ kind: "vehicle", vehicle: v })} className="min-w-0 flex-1 text-left">
                    <span className="block truncate font-black">{v.name}</span>
                    <span className="block truncate text-sm font-semibold text-[var(--dim)]">{vehicleShortLabel(v)}{v.mileage != null ? ` · ${v.mileage.toLocaleString()} mi` : ""} · {openCount} open{next ? ` · Next: ${next.title} ${formatDayShort(next.dueDate)}` : ""}</span>
                    {v.notes ? <span className="block truncate text-sm text-[var(--dim)]">{v.notes}</span> : null}
                  </button>
                  {confirmDeleteVehicle === v.id ? (
                    <span className="flex shrink-0 gap-1">
                      <button type="button" onClick={() => deleteVehicle.mutate({ id: v.id })} className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-black text-white">Delete</button>
                      <button type="button" onClick={() => setConfirmDeleteVehicle(null)} className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-bold">Keep</button>
                    </span>
                  ) : (
                    <span className="flex shrink-0 gap-1">
                      <button type="button" aria-label={`Edit ${v.name}`} onClick={() => setSheet({ kind: "vehicle", vehicle: v })} className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface)]"><Pencil size={15} /></button>
                      <button type="button" aria-label={`Delete vehicle ${v.name}`} onClick={() => setConfirmDeleteVehicle(v.id)} className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface)] text-[var(--dim)]"><Trash2 size={15} /></button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {totalCost > 0 ? <p className="mt-3 font-semibold text-[var(--dim)] tnum">Total spent on completed service: {moneyExact(totalCost)}</p> : null}
        </section>
      ) : (
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
          <Car size={36} className="mx-auto text-[var(--accent)]" />
          <h2 className="mt-2 text-lg font-black">No vehicles yet</h2>
          <p className="mt-1 font-semibold text-[var(--dim)]">Add your first vehicle to start tracking maintenance, oil changes, tire rotations, brake checks, inspections, and more.</p>
          <button type="button" onClick={() => setSheet({ kind: "vehicle" })} className="mx-auto mt-4 flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 font-black text-white"><Plus size={18} strokeWidth={3} /> Add Vehicle</button>
        </section>
      )}

      {vehicles.length > 0 ? (
        <>
          <div className="flex gap-2" role="group" aria-label="Filter maintenance">
            {(["open", "all", "done"] as const).map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`rounded-full px-4 py-1.5 font-black capitalize ${filter === f ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"}`}>{f === "done" ? "Completed" : f}</button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="text-[var(--dim)]">{filter === "done" ? "No completed service yet. Check off a task when it's done and it will show here with its cost and date." : "No open service due. Tap Add Service to schedule oil, tires, brakes, or anything else."}</p>
          ) : (
            groups.map((g) => (
              <section key={g.title}>
                <h2 className={`mb-2 text-sm font-black tracking-wide uppercase ${g.title === "Overdue" ? "text-red-400" : "text-[var(--dim)]"}`}>{g.title}</h2>
                <ul className="flex flex-col gap-2">
                  {g.tasks.map((t) => {
                    const veh = vehicles.find((v) => v.id === t.vehicleId);
                    const overdue = !t.done && t.dueDate < today;
                    return (
                      <li key={t.id} className={`flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${overdue ? "border-red-500/60 bg-red-500/10" : "border-[var(--border)] bg-[var(--surface)]"}`}>
                        <CheckButton done={t.done} label={`Mark "${t.title}" ${t.done ? "not done" : "done"}`} onToggle={() => toggleAuto.mutate({ id: t.id, done: !t.done, completedDate: !t.done ? today : null })} />
                        <button type="button" onClick={() => setSheet({ kind: "autoTask", task: t })} className="min-w-0 flex-1 text-left">
                          <span className={`block truncate font-bold ${t.done ? "text-[var(--dim)] line-through" : ""}`}>{t.title}</span>
                          <span className={`block text-sm font-semibold ${overdue ? "text-red-400" : "text-[var(--dim)]"}`}>
                            {veh ? `${veh.name} · ` : ""}{t.done && t.completedDate ? `Done ${formatDayShort(t.completedDate)}` : overdue ? `Was due ${formatDayShort(t.dueDate)} · ${daysOverdue(t.dueDate, today)}d overdue` : `Due ${relativeDayLabel(t.dueDate).toLowerCase()} · ${formatDayShort(t.dueDate)}`}{t.dueMileage ? ` · ${t.dueMileage.toLocaleString()} mi` : ""}{t.costCents ? ` · ${money(t.costCents)}` : ""}
                          </span>
                          {t.notes ? <span className="block truncate text-sm text-[var(--dim)]">{t.notes}</span> : null}
                        </button>
                        <Wrench size={15} className={`shrink-0 ${overdue ? "text-red-400" : "text-[var(--dim)]"}`} aria-hidden="true" />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
          <div className="flex flex-wrap gap-2">
            {AUTO_SERVICE_SUGGESTIONS.slice(0, 6).map((s) => (
              <button key={s} type="button" onClick={() => setSheet({ kind: "autoTask" })} className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm font-bold text-[var(--dim)]">+ {s}</button>
            ))}
          </div>
          <p className="text-sm font-semibold text-[var(--dim)]">Tap a suggestion or Add Service to schedule it. Pick the vehicle, date, and mileage in the form.</p>
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------ Settings tab ------------------------------ */

function SettingsTab({
  data,
  setSheet,
  theme,
  themePref,
  onThemePref,
  authUser,
  onSignOut,
  onRequestSignOut,
  goTab,
  install,
}: {
  data: HubData;
  setSheet: (s: Sheet) => void;
  theme: "dark" | "light";
  themePref: ThemePreference;
  onThemePref: (pref: ThemePreference) => void;
  authUser: AuthUser;
  onSignOut: () => void;
  // Opens the sign-out warning; onSignOut above stays the direct sign-out
  // used by leave-hub / delete-hub success, which must not warn.
  onRequestSignOut: () => void;
  goTab: (t: Tab) => void;
  // Add to Home Screen state (web app only — installed hides it).
  install: InstallPromptState;
}) {
  const qc = useQueryClient();
  const setBackground = useHubMutation((args: { color: BackgroundId }) => api.setBackgroundColor(args));
  // The caller's role, fresh from the server's account list (falling back
  // to the role saved at sign-in). Only owners can change per-hub settings;
  // everyone still sees the saved values.
  const myAccount = (data.accounts ?? []).find((a) => a.email.toLowerCase() === authUser.email.toLowerCase());
  const isOwner = myAccount?.role === "owner" || authUser.role === "owner";
  // The tip jar link and contact email are GLOBAL — set by the app owner
  // (household 1) for every hub. Only an owner of household 1 can edit them.
  const isAppOwner = isOwner && data.householdId === 1;
  // Delete hub danger zone (bottom of Settings, visible to everyone):
  // two-step confirm — arm it, then type the hub's name to enable the
  // final delete. The name falls back to DELETE when the hub was never named.
  // Only the hub CREATOR may delete it (the server enforces this too):
  // the creator is the account id getHub returns. When it's unknown
  // (older hubs), fall back to owners, mirroring the server's fallback.
  const isCreator =
    data.creatorAccountId != null ? myAccount?.id === data.creatorAccountId : isOwner;
  // App usage totals (creator only): the query only runs for the hub
  // creator of household 1, and the server refuses anyone else — so the
  // numbers are never sent to another owner, a member, or a child. (The
  // server also requires household 1, so the creator of some other hub
  // can't see them either.)
  const canSeeAppUsage = isCreator && isAppOwner;
  const appUsage = useQuery({
    queryKey: ["appUsage"],
    queryFn: () => api.getAppUsage({}),
    enabled: canSeeAppUsage,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
  // Push notifications on this device: on means due reminders and
  // past-due alerts reach this phone even when the hub is closed. This is
  // per device, not per hub — turning it off here leaves other devices
  // alone. On iPhone, push only works once Helpful Hub is added to the
  // Home Screen.
  const [pushState, setPushState] = useState<"unsupported" | "off" | "on" | "denied" | "busy">("off");
  const [pushNote, setPushNote] = useState("");
  useEffect(() => {
    let cancelled = false;
    if (!pushSupported()) {
      setPushState("unsupported");
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      setPushState("denied");
      return;
    }
    void getPushSubscription()
      .then((sub) => {
        if (!cancelled) setPushState(sub ? "on" : "off");
      })
      .catch(() => {
        if (!cancelled) setPushState("off");
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const togglePush = async () => {
    if (pushState === "busy") return;
    setPushNote("");
    setPushState("busy");
    try {
      if (pushState === "on") {
        await disablePush();
        setPushState("off");
        return;
      }
      // An explicit tap is the right moment to ask for permission if the
      // browser hasn't asked yet — the auto prompt on sign-in only runs once.
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        const p = await Notification.requestPermission().catch(() => "denied" as NotificationPermission);
        if (p !== "granted") {
          setPushState("denied");
          setPushNote("Notifications are blocked. Allow them in your browser settings first.");
          return;
        }
      }
      const res = await enablePush();
      if (res === "on") setPushState("on");
      else if (res === "denied") {
        setPushState("denied");
        setPushNote("Notifications are blocked. Allow them in your browser settings first.");
      } else {
        setPushState("off");
        setPushNote("Push notifications aren't available on this browser. Reminders still pop up while the hub is open.");
      }
    } catch {
      setPushState("off");
      setPushNote("Couldn't turn push notifications on. Try again.");
    }
  };
  // Google Calendar sync: the caller's own phone calendar. Imported
  // events are shared with the whole hub — everyone sees them, labeled
  // with the caller's name — and hub events they add are copied to
  // their Google Calendar. The connection itself stays per-account.
  const gcal = data.googleCalendar ?? { connected: false, googleEmail: null, lastSyncedAt: null, lastError: null };
  const [gcalBusy, setGcalBusy] = useState(false);
  const [gcalNote, setGcalNote] = useState("");
  const [gcalError, setGcalError] = useState("");
  const [gcalDisconnectArmed, setGcalDisconnectArmed] = useState(false);
  const gcalLastSyncedLabel = gcal.lastSyncedAt
    ? new Date(gcal.lastSyncedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : null;
  const connectGoogleCalendar = async () => {
    if (gcalBusy) return;
    setGcalBusy(true);
    setGcalError("");
    setGcalNote("");
    try {
      const { url } = await api.getGoogleCalendarAuthUrl({});
      window.location.href = url;
    } catch (err) {
      setGcalBusy(false);
      setGcalError(err instanceof Error && err.message ? err.message : "Couldn't start the Google connection. Try again.");
    }
  };
  const refreshGoogleCalendar = async () => {
    if (gcalBusy) return;
    setGcalBusy(true);
    setGcalError("");
    setGcalNote("");
    try {
      const res = await api.syncGoogleCalendar({ force: true });
      setGcalNote(`Synced. ${res.imported} event${res.imported === 1 ? "" : "s"} from Google Calendar.`);
      await qc.invalidateQueries({ queryKey: ["hub"] });
    } catch (err) {
      setGcalError(err instanceof Error && err.message ? err.message : "Couldn't sync with Google Calendar. Try again.");
    } finally {
      setGcalBusy(false);
    }
  };
  const disconnectGoogleCalendar = async () => {
    if (gcalBusy) return;
    if (!gcalDisconnectArmed) {
      setGcalDisconnectArmed(true);
      return;
    }
    setGcalBusy(true);
    setGcalError("");
    setGcalNote("");
    try {
      await api.disconnectGoogleCalendar({});
      setGcalDisconnectArmed(false);
      setGcalNote("Google Calendar disconnected. Its imported events were removed from the hub.");
      await qc.invalidateQueries({ queryKey: ["hub"] });
    } catch (err) {
      setGcalError(err instanceof Error && err.message ? err.message : "Couldn't disconnect. Try again.");
    } finally {
      setGcalBusy(false);
    }
  };
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const deleteConfirmRequired = data.householdName?.trim() ? data.householdName.trim() : "DELETE";
  const deleteHousehold = useMutation({
    mutationFn: async () => await api.deleteHousehold({}),
    onSuccess: () => { onSignOut(); },
    onError: (e) => setDeleteError(e.message || "Couldn't delete this hub. Try again."),
  });
  const [householdDraft, setHouseholdDraft] = useState(data.householdName ?? "");
  const [householdColorDraft, setHouseholdColorDraft] = useState(data.householdColor);
  const [householdError, setHouseholdError] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const setHousehold = useMutation({
    mutationFn: async (args: { name: string }) => await api.setHouseholdName(args),
    onSuccess: () => { setSavedNote("Household name saved."); void qc.invalidateQueries({ queryKey: ["hub"] }); },
    onError: (e) => setHouseholdError(e.message || "Couldn't save. Try again."),
  });
  const setHouseholdColor = useMutation({
    mutationFn: async (args: { color: string }) => await api.setHouseholdColor(args),
    onSuccess: () => { setSavedNote("Household saved."); void qc.invalidateQueries({ queryKey: ["hub"] }); },
    onError: (e) => setHouseholdError(e.message || "Couldn't save. Try again."),
  });
  const [tipDraft, setTipDraft] = useState(data.tipJarUrl ?? "");
  const [tipError, setTipError] = useState("");
  const [tipNote, setTipNote] = useState("");
  const [tipEditing, setTipEditing] = useState(!data.tipJarUrl);
  const setTipJar = useMutation({
    mutationFn: async (args: { url: string }) => await api.setTipJarUrl(args),
    onSuccess: (_result, vars) => {
      setTipNote(vars.url ? "Tip jar link saved." : "Tip jar link removed.");
      setTipError("");
      if (vars.url) setTipEditing(false);
      void qc.invalidateQueries({ queryKey: ["hub"] });
    },
    onError: (e) => setTipError(e.message || "Couldn't save that link. Try again."),
  });
  const submitTipJar = (e: FormEvent) => {
    e.preventDefault();
    const url = tipDraft.trim();
    if (!url) { setTipError("Paste your tip page link first, Cash App, Venmo, PayPal, Ko-fi, or any tip page."); return; }
    setTipError(""); setTipNote("");
    setTipJar.mutate({ url });
  };
  const setTipJarHidden = useMutation({
    mutationFn: async (args: { hidden: boolean }) => await api.setTipJarHidden(args),
    onSuccess: (_result, vars) => {
      setTipNote(vars.hidden ? "Support Us removed from the top." : "Support Us is back at the top.");
      setTipError("");
      void qc.invalidateQueries({ queryKey: ["hub"] });
    },
    onError: (e) => setTipError(e.message || "Couldn't save that change. Try again."),
  });
  const [contactDraft, setContactDraft] = useState(data.contactEmail ?? "");
  const [contactError, setContactError] = useState("");
  const [contactNote, setContactNote] = useState("");
  const [contactEditing, setContactEditing] = useState(!data.contactEmail);
  const setContact = useMutation({
    mutationFn: async (args: { contactEmail: string }) => await api.setContactEmail(args),
    onSuccess: (_result, vars) => {
      setContactNote(vars.contactEmail ? "Contact email saved." : "Contact email removed.");
      setContactError("");
      if (vars.contactEmail) setContactEditing(false);
      void qc.invalidateQueries({ queryKey: ["hub"] });
    },
    onError: (e) => setContactError(e.message || "Couldn't save that email. Try again."),
  });
  const submitContact = (e: FormEvent) => {
    e.preventDefault();
    const email = contactDraft.trim();
    if (!email) { setContactError("Add a contact email first. The address people should email to reach you."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setContactError("That doesn't look like a valid email address. Check it and try again."); return; }
    setContactError(""); setContactNote("");
    setContact.mutate({ contactEmail: email });
  };
  const openCount = (data.autoTasks ?? []).filter((t) => !t.done).length;
  const overdueAuto = (data.autoTasks ?? []).filter((t) => !t.done && t.dueDate < todayKey()).length;
  const submitHousehold = (e: FormEvent) => {
    e.preventDefault();
    if (!householdDraft.trim()) { setHouseholdError("Give your household a name first, or leave the current one."); return; }
    setHouseholdError(""); setSavedNote("");
    setHousehold.mutate({ name: householdDraft.trim() });
    if (householdColorDraft !== data.householdColor) {
      setHouseholdColor.mutate({ color: householdColorDraft });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-black">Settings</h1>
        <p className="mt-1 text-[var(--dim)]">Support Us</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="Add to Home Screen">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Home size={19} className="text-[var(--accent)]" /> Add to Home Screen</h2>
        {install.installed ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-[var(--dim)]"><Check size={17} className="shrink-0 text-teal-400" /> Helpful Hub is installed on your home screen.</p>
        ) : install.isIOS ? (
          <p className="flex items-start gap-2 text-sm font-semibold text-[var(--dim)]"><Share2 size={17} className="mt-0.5 shrink-0 text-[var(--accent)]" /><span>Open Helpful Hub in Safari, tap Share, then Add to Home Screen.</span></p>
        ) : (
          <>
            <p className="text-sm font-semibold text-[var(--dim)]">Open Helpful Hub like an app, straight from your home screen.</p>
            <button type="button" onClick={() => { void install.promptInstall(); }} className="mt-3 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">Add to Home Screen</button>
            {!install.canPrompt ? <p className="mt-2 text-sm font-semibold text-[var(--dim)]">If nothing pops up, open Helpful Hub in Chrome on your phone and come back here.</p> : null}
          </>
        )}
      </section>

      {canSeeAppUsage ? (
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="App usage">
          <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Users size={19} className="text-[var(--accent)]" /> App usage</h2>
          <p className="text-sm font-semibold text-[var(--dim)]">How many people use Helpful Hub. Only you can see this.</p>
          {appUsage.data ? (
            <dl className="mt-3 grid grid-cols-3 gap-3">
              <div>
                <dt className="text-sm font-semibold text-[var(--dim)]">Accounts</dt>
                <dd className="text-2xl font-black">{appUsage.data.totalAccounts}</dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-[var(--dim)]">Households</dt>
                <dd className="text-2xl font-black">{appUsage.data.totalHouseholds}</dd>
              </div>
              <div>
                <dt className="text-sm font-semibold text-[var(--dim)]">New in 30 days</dt>
                <dd className="text-2xl font-black">{appUsage.data.accountsLast30Days}</dd>
              </div>
            </dl>
          ) : appUsage.isPending ? (
            <p className="mt-3 text-sm font-semibold text-[var(--dim)]">Loading…</p>
          ) : (
            <p className="mt-3 text-sm font-semibold text-[var(--dim)]">Couldn&apos;t load usage right now.</p>
          )}
        </section>
      ) : null}

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="Support Us">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Heart size={19} className="text-[var(--accent)]" /> Support Us</h2>
        <p className="text-sm font-semibold text-[var(--dim)]">Enjoying Helpful Hub? Leaving a tip is a kind way to say thanks and helps keep the app free.</p>
        {data.tipJarHidden && isOwner ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" disabled={setTipJarHidden.isPending} onClick={() => { setTipNote(""); setTipError(""); setTipJarHidden.mutate({ hidden: false }); }} className="rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-black text-white disabled:opacity-50">Support Us</button>
          </div>
        ) : null}
        {data.tipJarUrl && !tipEditing ? (
          <div className="mt-3 flex flex-col gap-2">
            <a href={data.tipJarUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white">
              <Heart size={17} /> Support Us
            </a>
            <p className="truncate text-sm font-semibold text-[var(--dim)]">{data.tipJarUrl}</p>
            {tipNote ? <p className="text-sm font-bold text-teal-400">{tipNote}</p> : null}
            {tipError ? <p className="text-sm font-bold text-red-400">{tipError}</p> : null}
            {isAppOwner ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { setTipDraft(data.tipJarUrl ?? ""); setTipNote(""); setTipError(""); setTipEditing(true); }} className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-black">Change link</button>
                {!data.tipJarHidden ? <button type="button" disabled={setTipJarHidden.isPending} onClick={() => { setTipNote(""); setTipError(""); setTipJarHidden.mutate({ hidden: true }); }} className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-black disabled:opacity-50">Remove from top</button> : null}
                <button type="button" disabled={setTipJar.isPending} onClick={() => { setTipNote(""); setTipError(""); setTipJar.mutate({ url: "" }); }} className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-black text-red-400 disabled:opacity-50">Remove tip jar</button>
              </div>
            ) : (
              <p className="text-sm font-semibold text-[var(--dim)]">Set by Helpful Hub. Only the app owner can change this.</p>
            )}
          </div>
        ) : (
          <form onSubmit={submitTipJar} className="mt-3 flex flex-col gap-3">
            <div>
              <label htmlFor="tip-jar-url" className={labelCls}>Your tip page link</label>
              <input {...FIELDS.setTipJarUrl.url} type="url" inputMode="url" id="tip-jar-url" value={tipDraft} onChange={(e) => setTipDraft(e.target.value)} placeholder="Paste your tip page link here" disabled={!isAppOwner} className={inputCls} />
              <p className="mt-1 text-sm font-semibold text-[var(--dim)]">Paste the link to your tip page and the Support Us button will open it.</p>
            </div>
            {tipError ? <p className="text-sm font-bold text-red-400">{tipError}</p> : null}
            {tipNote ? <p className="text-sm font-bold text-teal-400">{tipNote}</p> : null}
            {!isAppOwner ? <p className="text-sm font-semibold text-[var(--dim)]">Set by Helpful Hub. Only the app owner can change this.</p> : null}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={setTipJar.isPending || !isAppOwner} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white disabled:opacity-60">Save Tip Link</button>
              {data.tipJarUrl ? <button type="button" onClick={() => setTipEditing(false)} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black">Cancel</button> : null}
            </div>
          </form>
        )}
      </section>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="Contact us">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Mail size={19} className="text-[var(--accent)]" /> Contact Us</h2>
        <p className="text-sm font-semibold text-[var(--dim)]">Questions or feedback? Get in touch at this address.</p>
        {data.contactEmail && !contactEditing ? (
          <div className="mt-3 flex flex-col gap-2">
            <a href={`mailto:${data.contactEmail}`} className="flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white">
              <Mail size={17} /> Email us
            </a>
            <p className="truncate text-sm font-semibold text-[var(--dim)]">{data.contactEmail}</p>
            {contactNote ? <p className="text-sm font-bold text-teal-400">{contactNote}</p> : null}
            {isAppOwner ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { setContactDraft(data.contactEmail ?? ""); setContactNote(""); setContactError(""); setContactEditing(true); }} className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-black">Change email</button>
                <button type="button" disabled={setContact.isPending} onClick={() => { setContactNote(""); setContactError(""); setContact.mutate({ contactEmail: "" }); }} className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-black text-red-400 disabled:opacity-50">Remove contact email</button>
              </div>
            ) : (
              <p className="text-sm font-semibold text-[var(--dim)]">Set by Helpful Hub. Only the app owner can change this.</p>
            )}
          </div>
        ) : (
          <form onSubmit={submitContact} className="mt-3 flex flex-col gap-3">
            <div>
              <label htmlFor="contact-email" className={labelCls}>Contact email</label>
              <input {...FIELDS.setContactEmail.contactEmail} type="email" inputMode="email" id="contact-email" value={contactDraft} onChange={(e) => setContactDraft(e.target.value)} placeholder="you@example.com" disabled={!isAppOwner} className={inputCls} />
              <p className="mt-1 text-sm font-semibold text-[var(--dim)]">Add the email address where you want people to reach you.</p>
            </div>
            {contactError ? <p className="text-sm font-bold text-red-400">{contactError}</p> : null}
            {contactNote ? <p className="text-sm font-bold text-teal-400">{contactNote}</p> : null}
            {!isAppOwner ? <p className="text-sm font-semibold text-[var(--dim)]">Set by Helpful Hub. Only the app owner can change this.</p> : null}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={setContact.isPending || !isAppOwner} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white disabled:opacity-60">Save Contact Email</button>
              {data.contactEmail ? <button type="button" onClick={() => setContactEditing(false)} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black">Cancel</button> : null}
            </div>
          </form>
        )}
      </section>
      </div>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-black"><Home size={19} className="text-[var(--accent)]" /> Household</h2>
        <form onSubmit={submitHousehold} className="flex flex-col gap-3">
          <div>
            <label htmlFor="household-name" className={labelCls}>Household name</label>
            <input {...FIELDS.setHouseholdName.name} id="household-name" value={householdDraft} onChange={(e) => setHouseholdDraft(e.target.value)} placeholder="e.g. The Smith Household" className={inputCls} />
            <p className="mt-1 text-sm font-semibold text-[var(--dim)]">Currently: {data.householdName ?? "Helpful Hub (default)"} · {data.members.length} member{data.members.length === 1 ? "" : "s"} · {(data.vehicles ?? []).length} vehicle{(data.vehicles ?? []).length === 1 ? "" : "s"}</p>
          </div>
          <ColorSwatchPicker value={householdColorDraft} onChange={setHouseholdColorDraft} label="Household bar color" />
          {householdError ? <p className="text-sm font-bold text-red-400">{householdError}</p> : null}
          {savedNote ? <p className="text-sm font-bold text-teal-400">{savedNote}</p> : null}
          <button type="submit" disabled={setHousehold.isPending} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white disabled:opacity-60">Save Household</button>
        </form>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => goTab("auto")} className="rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-left"><span className="block font-black">Auto</span><span className="block text-sm font-semibold text-[var(--dim)]">{openCount} open{overdueAuto > 0 ? ` · ${overdueAuto} overdue` : ""} · View vehicles</span></button>
          <button type="button" onClick={() => goTab("budget")} className="rounded-2xl bg-[var(--surface-2)] px-3 py-3 text-left"><span className="block font-black">Budget</span><span className="block text-sm font-semibold text-[var(--dim)]">{data.monthlyBudgetCents != null ? `${moneyExact(data.monthlyBudgetCents)}/mo budget` : "No budget set"} · {data.bills.length} bills</span></button>
        </div>
      </section>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="People and invites">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Users size={19} className="text-[var(--accent)]" /> People &amp; Invites</h2>
        <InviteManager data={data} authUser={authUser} onRemoveSelf={onSignOut} idPrefix="settings-invite" />
      </section>

      <FamilySection data={data} setSheet={setSheet} />

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="Fingerprint sign-in">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black"><Fingerprint size={19} className="text-[var(--accent)]" /> Fingerprint sign-in</h2>
        <PasskeyManager />
      </section>
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-black"><Settings size={19} className="text-[var(--accent)]" /> Appearance</h2>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-3">
          <div><p className="font-black">Theme</p><p className="text-sm font-semibold text-[var(--dim)]">{themePref === "system" ? `System. Follows your phone (currently ${theme === "dark" ? "Dark" : "Light"})` : themePref === "dark" ? "Dark. Deep navy." : "Light. Light blue."}</p></div>
          <div className="flex shrink-0 gap-1 rounded-full bg-[var(--surface)] p-1" role="group" aria-label="Theme">
            {(["system", "dark", "light"] as const).map((p) => (
              <button key={p} type="button" aria-pressed={themePref === p} onClick={() => onThemePref(p)} className={`rounded-full px-3 py-1.5 text-sm font-black ${themePref === p ? "bg-[var(--accent)] text-white" : ""}`}>{p === "system" ? "System" : p === "dark" ? "Dark" : "Light"}</button>
            ))}
          </div>
        </div>
        <div className="mt-2 rounded-2xl bg-[var(--surface-2)] px-3 py-3">
          <p className="font-black">Background color</p>
          <p className="text-sm font-semibold text-[var(--dim)]">For everyone in the hub.</p>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Background color">
            {BACKGROUND_OPTIONS.map((o) => {
              const selected = (data.backgroundColor ?? "navy") === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`Background ${o.label}`}
                  onClick={() => setBackground.mutate({ color: o.id })}
                  className={`flex items-center gap-2 rounded-full py-1.5 pr-3 pl-1.5 text-sm font-black ${selected ? "bg-[var(--accent)] text-white" : "bg-[var(--surface)]"}`}
                >
                  <span
                    aria-hidden="true"
                    className="h-6 w-6 rounded-full border border-[var(--border)]"
                    style={{ background: o.swatch }}
                  />
                  {o.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-3">
          <div className="min-w-0"><p className="font-black">Push notifications</p><p className="text-sm font-semibold text-[var(--dim)]">{pushState === "unsupported" ? "Not available on this browser" : pushState === "denied" ? "Blocked. Allow notifications in your browser settings." : pushState === "on" ? "On. Reminders reach this phone even when the hub is closed." : "Off. Reminders only pop up while the hub is open."}</p>{pushNote ? <p className="mt-1 text-sm font-semibold text-red-400">{pushNote}</p> : null}</div>
          <button type="button" onClick={togglePush} disabled={pushState === "unsupported" || pushState === "busy"} className="shrink-0 rounded-full bg-[var(--surface)] px-4 py-2 font-black disabled:opacity-40">{pushState === "on" ? "On" : "Off"}</button>
        </div>
        <p className="mt-3 text-sm font-semibold text-[var(--dim)]">Reminders ring up to 3 per event, chore, bill, or meal. Notifications are on automatically: when a reminder fires, a notification pops up while the hub is open, and anything past due, an unpaid bill, an unfinished chore, or overdue auto service, notifies once a day while it stays past due, even if no reminder was set on it (your browser may ask once to allow them). With push notifications on, those same alerts also reach this phone when the hub is closed. Past-due and due-reminder alerts also show in a Notifications banner at the top of the hub. On iPhone, push only works once Helpful Hub is added to the Home Screen.</p>
      </section>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-black"><CalendarDays size={19} className="text-[var(--accent)]" /> Google Calendar</h2>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-3">
          <div className="min-w-0">
            <p className="font-black">{gcal.connected ? `Connected — ${gcal.googleEmail}` : "Not connected"}</p>
            <p className="text-sm font-semibold text-[var(--dim)]">
              {gcal.connected
                ? gcalLastSyncedLabel
                  ? `Last synced ${gcalLastSyncedLabel}`
                  : "Connected — syncing on the next hub load"
                : "See your phone calendar events in the hub, and send hub events to your phone."}
            </p>
            {gcal.lastError ? <p className="mt-1 text-sm font-bold text-red-400">{gcal.lastError}</p> : null}
            {gcalNote ? <p className="mt-1 text-sm font-bold text-teal-400">{gcalNote}</p> : null}
            {gcalError ? <p className="mt-1 text-sm font-bold text-red-400">{gcalError}</p> : null}
          </div>
          <div className="flex shrink-0 flex-wrap gap-1">
            {gcal.connected ? (
              <>
                <button type="button" onClick={refreshGoogleCalendar} disabled={gcalBusy} className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-4 py-2 font-black disabled:opacity-40"><RefreshCw size={15} /> Refresh</button>
                <button type="button" onClick={disconnectGoogleCalendar} disabled={gcalBusy} className="rounded-full bg-[var(--surface)] px-4 py-2 font-black text-red-400 disabled:opacity-40">{gcalDisconnectArmed ? "Tap again to disconnect" : "Disconnect"}</button>
              </>
            ) : (
              <button type="button" onClick={connectGoogleCalendar} disabled={gcalBusy} className="rounded-full bg-[var(--accent)] px-4 py-2 font-black text-white disabled:opacity-40">{gcalBusy ? "Opening Google…" : "Connect Google Calendar"}</button>
            )}
          </div>
        </div>
        <p className="mt-3 text-sm font-semibold text-[var(--dim)]">Your phone events show on the hub calendar for everyone in the hub, labeled with your name, and when someone else in the hub connects their calendar, you see theirs the same way. Events you add in the hub are copied to your Google Calendar. Imported events can&apos;t be edited or deleted from the hub; change them in Google Calendar instead, then Refresh here. If you edit a hub event on Google, the hub won&apos;t pick that edit up. The next time you edit it in the hub, the hub&apos;s copy overwrites Google&apos;s.</p>
      </section>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <h2 className="mb-3 text-lg font-black">Your Hub at a Glance</h2>
        <ul className="grid grid-cols-2 gap-2 text-sm">
          <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"><span className="block text-xl font-black tnum">{data.events.length}</span><span className="font-semibold text-[var(--dim)]">Events</span></li>
          <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"><span className="block text-xl font-black tnum">{data.chores.filter((c) => !c.done).length}</span><span className="font-semibold text-[var(--dim)]">Open chores</span></li>
          <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"><span className="block text-xl font-black tnum">{data.bills.length}</span><span className="font-semibold text-[var(--dim)]">Recurring bills</span></li>
          <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"><span className="block text-xl font-black tnum">{(data.vehicles ?? []).length} / {openCount}</span><span className="font-semibold text-[var(--dim)]">Vehicles / Open auto</span></li>
          <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"><span className="block text-xl font-black tnum">{data.lists.length}</span><span className="font-semibold text-[var(--dim)]">Lists</span></li>
          <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5"><span className="block text-xl font-black tnum">{data.expenses.length}</span><span className="font-semibold text-[var(--dim)]">Expenses logged</span></li>
        </ul>
      </section>

      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
        <h2 className="mb-2 text-lg font-black">Account</h2>
        <p className="font-bold">{authUser.name}</p>
        <p className="text-sm font-semibold text-[var(--dim)]">
          {authUser.email}
          {authUser.id != null
            ? ` · Your login${authUser.role === "owner" ? " (owner)" : ""}. Sign in with it on any phone or browser`
            : " · Signed in on this device (older device-only sign-in)"}
        </p>
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
          {authUser.id != null
            ? "Your login is saved on the Helpful Hub server, and everyone you've invited signs in with their own. Your hub data is shared and stays saved when anyone signs out. Signing out never deletes bills, chores, meals, or auto records."
            : "Your hub data is saved in Helpful Hub and stays there when you sign out. Signing out never deletes bills, chores, meals, or auto records. See People & Invites above to move this login onto the server."}
        </p>
        <button type="button" onClick={onRequestSignOut} className="mt-3 flex items-center gap-2 rounded-xl border border-red-500/40 px-4 py-2.5 font-black text-red-400"><LogOut size={16} /> Sign out</button>
      </section>

      <section className="rounded-3xl border border-red-500/60 bg-red-500/10 p-4 sm:p-5" aria-label="Delete hub">
        <h2 className="mb-2 flex items-center gap-2 text-lg font-black text-red-400"><TriangleAlert size={19} /> Delete hub</h2>
        {!deleteArmed ? (
          <>
            <p className="text-sm font-semibold text-[var(--dim)]">Permanently delete this entire hub. Everything in it, for everyone in it. This can&apos;t be undone.</p>
            {isCreator ? (
              <button type="button" onClick={() => { setDeleteArmed(true); setDeleteError(""); setDeleteConfirmText(""); }} className="mt-3 rounded-xl bg-red-600 px-4 py-2.5 font-black text-white">Delete hub…</button>
            ) : (
              <p className="mt-3 text-sm font-semibold text-[var(--dim)]">Only the hub creator can delete this hub.</p>
            )}
          </>
        ) : (
          <>
            <p className="text-sm font-bold text-red-400">Warning. This permanently deletes the whole hub, and it can&apos;t be undone:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold text-[var(--dim)]">
              <li>All bills, chores, meals, lists, events, reminders, expenses, and budgets</li>
              <li>All vehicles and auto services</li>
              <li>All family members&apos; access to this hub</li>
              <li>All logins for this hub, including yours. Everyone will be signed out</li>
              <li>All invites for this hub</li>
            </ul>
            {data.householdId === 1 ? (
              <p className="mt-2 text-sm font-bold text-red-400">This is the main hub, so deleting it also removes the tip jar link and contact email from every hub.</p>
            ) : null}
            <div className="mt-3">
              <label htmlFor="delete-hub-confirm" className={labelCls}>Type <span className="font-black text-red-400">{deleteConfirmRequired}</span> to confirm</label>
              <input id="delete-hub-confirm" value={deleteConfirmText} onChange={(e) => setDeleteConfirmText(e.target.value)} placeholder={deleteConfirmRequired} autoComplete="off" className={inputCls} />
            </div>
            {deleteError ? <p className="mt-2 text-sm font-bold text-red-400">{deleteError}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => { setDeleteArmed(false); setDeleteError(""); setDeleteConfirmText(""); }} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black">Cancel — keep my hub</button>
              <button type="button" disabled={deleteConfirmText.trim() !== deleteConfirmRequired || deleteHousehold.isPending} onClick={() => deleteHousehold.mutate()} className="rounded-xl bg-red-600 px-4 py-2.5 font-black text-white disabled:opacity-50">Yes, delete everything</button>
            </div>
          </>
        )}
      </section>

      <p className="pb-2 text-center text-sm font-semibold text-[var(--dim)]">
        <a href="/about" target="_blank" rel="noreferrer" className="font-black text-[var(--accent)]">About Helpful Hub</a>
        <span className="mx-2">·</span>
        <a href="/privacy" target="_blank" rel="noreferrer" className="font-black text-[var(--accent)]">Privacy Policy</a>
        <span className="mx-2">·</span>
        <a href="/terms" target="_blank" rel="noreferrer" className="font-black text-[var(--accent)]">Terms</a>
      </p>
    </div>
  );
}

/* --------------------------- Invite manager ---------------------------- */

/** The full invite loop in one place, shown on the Family tab (the main
    home for inviting) and in Settings → People & Invites: who can log in,
    creating an invite code, sharing it, and cancelling pending invites.
    Every login opens the same shared hub. */
function InviteManager({
  data,
  authUser,
  onRemoveSelf,
  idPrefix,
}: {
  data: HubData;
  authUser: AuthUser;
  onRemoveSelf?: () => void;
  idPrefix: string;
}) {
  const qc = useQueryClient();
  const accounts = data.accounts ?? [];
  const invites = data.invites ?? [];
  const pendingInvites = invites.filter((i) => i.status === "pending");
  const acceptedInvites = invites.filter((i) => i.status === "accepted");
  const myAccount = accounts.find((a) => a.email.toLowerCase() === authUser.email.toLowerCase());
  // Only owners can remove logins (the server enforces this too).
  const isOwner = myAccount?.role === "owner" || authUser.role === "owner";
  const [inviteForName, setInviteForName] = useState("");
  const [inviteForEmail, setInviteForEmail] = useState("");
  const [inviteError, setInviteError] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  const [lastInviteCode, setLastInviteCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [confirmingRemoveId, setConfirmingRemoveId] = useState<number | null>(null);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  // The "Share this code" card shows the code this device just created.
  // Once the hub data shows that code is no longer pending — someone
  // joined with it (the join consumes the code) or it was cancelled —
  // the card clears itself, so a used code is never shown as shareable.
  // A code only counts as gone after it was actually seen pending, so
  // the card doesn't flash away while the fresh hub data is still loading.
  const seenPendingCodes = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const inv of pendingInvites) seenPendingCodes.current.add(inv.code);
    if (
      lastInviteCode &&
      seenPendingCodes.current.has(lastInviteCode) &&
      !pendingInvites.some((i) => i.code === lastInviteCode)
    ) {
      setLastInviteCode(null);
    }
  }, [lastInviteCode, pendingInvites]);
  const createInvite = useMutation({
    mutationFn: async (args: { createdByName: string; createdByEmail: string; inviteeName: string; inviteeEmail: string }) => await api.createInvite(args),
    onSuccess: (result) => {
      setLastInviteCode(result.code);
      setInviteNote("Invite created. Share the code below with them. It works for 24 hours.");
      setInviteError("");
      setInviteForName("");
      setInviteForEmail("");
      void qc.invalidateQueries({ queryKey: ["hub"] });
    },
    onError: (e) => setInviteError(e.message || "Couldn't create that invite. Try again."),
  });
  const revokeInvite = useMutation({
    mutationFn: async (args: { id: number }) => await api.revokeInvite(args),
    onSuccess: () => { setInviteNote("Invite cancelled. That code can no longer be used."); void qc.invalidateQueries({ queryKey: ["hub"] }); },
    onError: (e) => setInviteError(e.message || "Couldn't cancel that invite. Try again."),
  });
  const removeAccount = useMutation({
    mutationFn: async (args: { id: number }) => await api.removeAccount(args),
    onSuccess: (_result, vars) => {
      setConfirmingRemoveId(null);
      void qc.invalidateQueries({ queryKey: ["hub"] });
      if (authUser.id != null && vars.id === authUser.id) onRemoveSelf?.();
    },
    onError: (e) => setInviteError(e.message || "Couldn't remove that login. Try again."),
  });
  // Any member can leave the hub themself — the server only ever
  // removes the caller's own login, and blocks the last login / last
  // owner from leaving. On success the session is gone server-side,
  // so sign out locally to land on the sign-in page.
  const leaveHousehold = useMutation({
    mutationFn: async () => await api.leaveHousehold({}),
    onSuccess: () => {
      setConfirmingLeave(false);
      onRemoveSelf?.();
    },
    onError: (e) => setInviteError(e.message || "Couldn't leave the hub. Try again."),
  });
  // Kid Safe View (owner-only): mark a member login as a Kid and link
  // it to one of the household's family members, so the kid only ever
  // sees that person's chores and events. Owners can never be kids.
  // Unmarking clears the link. The server enforces all of this too.
  const setKidFlag = useMutation({
    mutationFn: async (args: { id: number; isKid: boolean; memberId: number | null }) => await api.setKidFlag(args),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["hub"] }); },
    onError: (e) => setInviteError(e.message || "Couldn't change that. Try again."),
  });
  const addMember = useHubMutation((args: { name: string; color: string }) => api.addMember(args));
  // New members keep the auto-assign — the first unused palette color.
  const defaultMemberColor =
    PALETTE.find((c) => !data.members.some((m) => m.color === c.value))?.value ??
    PALETTE[0]?.value ?? "#F97316";
  // The name typed in a kid's "add family member to link" box, and
  // which account's box it belongs to.
  const [kidLinkName, setKidLinkName] = useState("");
  const [kidLinkFor, setKidLinkFor] = useState<number | null>(null);
  const inviteShareText = (code: string) =>
    `You're invited to join our Helpful Hub! Tap to join: https://helpfulhub.co/?invite=${encodeURIComponent(code)}, or enter code ${code} in the app. This code works for 24 hours.`;
  const copyInvite = async (code: string) => {
    const text = inviteShareText(code);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(code);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        setCopiedCode(code);
      } catch {
        setInviteError("Copy didn't work on this device. Long-press the code to copy it instead.");
      }
    }
  };
  const shareInvite = async (code: string) => {
    const text = inviteShareText(code);
    if (typeof navigator !== "undefined" && "share" in navigator) {
      try {
        await navigator.share({ title: "Join our Helpful Hub", text });
        return;
      } catch {
        /* share sheet dismissed — fall back to copy */
      }
    }
    void copyInvite(code);
  };
  const submitInvite = (e: FormEvent) => {
    e.preventDefault();
    const email = inviteForEmail.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setInviteError("That email doesn't look right. Check it, or leave the email blank and share the code with anyone.");
      return;
    }
    setInviteError("");
    setInviteNote("");
    setLastInviteCode(null);
    createInvite.mutate({
      createdByName: authUser.name,
      createdByEmail: authUser.email,
      inviteeName: inviteForName.trim(),
      inviteeEmail: email,
    });
  };

  return (
    <>
      <p className="text-sm font-semibold text-[var(--dim)]">
        Multiple people can log in. Each person gets their own email and password, and every
        login opens this same shared hub. Here&apos;s the loop: you create an invite code and
        share it, they join from the sign-in page with their own login, and once they&apos;re
        in they can invite the next person.
      </p>

      {!myAccount ? (
        <p className="mt-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5 text-sm font-bold">
          Heads up: this device is still signed in with your older device-only sign-in, so your
          login isn&apos;t on the server yet. It still works here, and to sign in on another
          phone and invite people as yourself, sign out once, then use Create account on the
          sign-in page with your email ({authUser.email}) to make your server login.
        </p>
      ) : null}

      <h3 className="mt-4 mb-2 text-sm font-black tracking-wide text-[var(--dim)] uppercase">
        Who can log in — {accounts.length} {accounts.length === 1 ? "person" : "people"}
      </h3>
      {accounts.length === 0 ? (
        <p className="text-sm font-semibold text-[var(--dim)]">
          No server logins yet. The first person to create an account from the sign-in page
          becomes the owner. After that, invite everyone else from here.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {accounts.map((a) => (
            <Fragment key={a.id}>
            <li className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--surface-3)] text-sm font-black" aria-hidden="true">
                {(a.name.trim()[0] ?? "?").toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 font-black">
                  <span className="truncate">{a.name}</span>
                  {a.role === "owner" ? <span className="rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[11px] font-black text-[var(--accent)]">Owner</span> : null}
                  {a.isKid ? <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-black text-amber-400">Child</span> : null}
                  {myAccount && a.id === myAccount.id ? <span className="rounded-full bg-teal-500/15 px-2 py-0.5 text-[11px] font-black text-teal-400">You</span> : null}
                </span>
                <span className="block truncate text-sm font-semibold text-[var(--dim)]">
                  {a.email}
                  {a.invitedByName ? ` · Invited by ${a.invitedByName}` : ""}
                  {a.lastLoginAtMs ? ` · Last signed in ${new Date(a.lastLoginAtMs).toLocaleDateString()}` : ""}
                </span>
              </span>
              {confirmingRemoveId === a.id ? (
                <span className="flex shrink-0 items-center gap-1">
                  <button type="button" disabled={removeAccount.isPending} onClick={() => removeAccount.mutate({ id: a.id })} className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-black text-white disabled:opacity-50">Remove login</button>
                  <button type="button" onClick={() => setConfirmingRemoveId(null)} className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-bold">Keep</button>
                </span>
              ) : myAccount && a.id === myAccount.id ? (
                confirmingLeave ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button type="button" disabled={leaveHousehold.isPending} onClick={() => leaveHousehold.mutate()} className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-black text-white disabled:opacity-50">Leave hub</button>
                    <button type="button" onClick={() => setConfirmingLeave(false)} className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-bold">Stay</button>
                  </span>
                ) : (
                  <button type="button" aria-label="Leave this hub" onClick={() => { setConfirmingLeave(true); setInviteError(""); }} className="shrink-0 rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-red-400">Leave hub</button>
                )
              ) : isOwner ? (
                <span className="flex shrink-0 items-center gap-1.5">
                  {/* Kid Safe View: only member logins can be marked as
                      kids — owners (including the creator) never can. */}
                  {a.role === "member" ? (
                    <button
                      type="button"
                      aria-pressed={a.isKid}
                      aria-label={a.isKid ? `Unmark ${a.name} as a child` : `Mark ${a.name} as a child`}
                      title={a.isKid ? "Child — tap to unmark" : "Mark as a child"}
                      disabled={setKidFlag.isPending}
                      onClick={() => setKidFlag.mutate({ id: a.id, isKid: !a.isKid, memberId: a.isKid ? null : (a.memberId ?? null) })}
                      className={`rounded-full px-3 py-1.5 text-sm font-black disabled:opacity-50 ${a.isKid ? "bg-amber-500 text-white" : "bg-[var(--surface)] text-[var(--dim)]"}`}
                    >
                      Child
                    </button>
                  ) : null}
                  <button type="button" aria-label={`Remove ${a.name}'s login`} onClick={() => { setConfirmingRemoveId(a.id); setInviteError(""); }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface)] text-[var(--dim)]">
                    <Trash2 size={16} />
                  </button>
                </span>
              ) : null}
            </li>
            {/* Kid Safe View: link this kid login to one of the
                household's family members — that's whose chores and
                events the kid sees. Or add the member on the spot. */}
            {a.isKid && isOwner ? (
              <li className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={`${idPrefix}-kid-link-${a.id}`} className="text-sm font-black">Linked to</label>
                  <select
                    id={`${idPrefix}-kid-link-${a.id}`}
                    value={a.memberId ?? ""}
                    disabled={setKidFlag.isPending}
                    onChange={(e) => setKidFlag.mutate({ id: a.id, isKid: true, memberId: e.target.value === "" ? null : Number(e.target.value) })}
                    className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm font-bold"
                  >
                    <option value="">Not linked yet</option>
                    {data.members.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
                <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                  {a.memberId == null
                    ? "Not linked yet. This login sees an empty child view until you link them to someone in the family."
                    : "They see only this person's chores and events. No bills, budget, or settings."}
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = kidLinkName.trim();
                    if (!name) return;
                    addMember.mutate(
                      { name, color: defaultMemberColor },
                      { onSuccess: (r) => {
                        setKidFlag.mutate({ id: a.id, isKid: true, memberId: r.id });
                        setKidLinkName("");
                        setKidLinkFor(null);
                      } },
                    );
                  }}
                  className="mt-2 flex gap-2"
                >
                  <input
                    value={kidLinkFor === a.id ? kidLinkName : ""}
                    onChange={(e) => { setKidLinkFor(a.id); setKidLinkName(e.target.value); }}
                    placeholder="Add a family member to link…"
                    aria-label={`Add a family member to link ${a.name} to`}
                    className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm font-bold"
                  />
                  <button type="submit" disabled={addMember.isPending || setKidFlag.isPending} className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-black text-white disabled:opacity-50">
                    Add &amp; link
                  </button>
                </form>
              </li>
            ) : null}
            </Fragment>
          ))}
        </ul>
      )}
      <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
        Removing a login only stops that person signing in. The shared hub and everything in
        it stay untouched.
      </p>

      <h3 className="mt-5 mb-2 flex items-center gap-2 text-sm font-black tracking-wide text-[var(--dim)] uppercase">
        <Ticket size={15} /> Invite someone new
      </h3>
      <form onSubmit={submitInvite} className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${idPrefix}-name`} className={labelCls}>Their name (optional)</label>
            <input {...FIELDS.createInvite.inviteeName} id={`${idPrefix}-name`} value={inviteForName} onChange={(e) => setInviteForName(e.target.value)} placeholder="e.g. John" className={inputCls} />
          </div>
          <div>
            <label htmlFor={`${idPrefix}-email`} className={labelCls}>Their email (optional)</label>
            <input {...FIELDS.createInvite.inviteeEmail} id={`${idPrefix}-email`} type="email" inputMode="email" value={inviteForEmail} onChange={(e) => setInviteForEmail(e.target.value)} placeholder="them@example.com" className={inputCls} />
          </div>
        </div>
        <p className="text-sm font-semibold text-[var(--dim)]">
          Helpful Hub doesn&apos;t send the invite for you. You&apos;ll get a code to share by
          text, message, or in person. Leave both blank to make a code anyone can use once.
        </p>
        {inviteError ? <p className="text-sm font-bold text-red-400">{inviteError}</p> : null}
        {inviteNote ? <p className="text-sm font-bold text-teal-400">{inviteNote}</p> : null}
        <button type="submit" disabled={createInvite.isPending} className="flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white disabled:opacity-60">
          <UserPlus size={17} /> {createInvite.isPending ? "Creating invite…" : "Create invite code"}
        </button>
      </form>

      {lastInviteCode ? (
        <div className="mt-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface-2)] px-4 py-3">
          <p className="text-sm font-black tracking-wide text-[var(--dim)] uppercase">Share this code</p>
          <p className="mt-1 text-2xl font-black tracking-[0.2em] tnum">{lastInviteCode}</p>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">This code works for 24 hours.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => void copyInvite(lastInviteCode)} className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-black">
              <Copy size={14} /> {copiedCode === lastInviteCode ? "Copied!" : "Copy invite message"}
            </button>
            <button type="button" onClick={() => void shareInvite(lastInviteCode)} className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-black text-white">
              <Share2 size={14} /> Share invite
            </button>
          </div>
          <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
            They tap the link and the code fills itself in, or they open Helpful Hub, tap
            “Have an invite code? Join your hub” on the sign-in page, and enter the code.
          </p>
        </div>
      ) : null}

      {pendingInvites.length > 0 ? (
        <>
          <h3 className="mt-5 mb-2 text-sm font-black tracking-wide text-[var(--dim)] uppercase">
            Waiting to join — {pendingInvites.length}
          </h3>
          <ul className="flex flex-col gap-2">
            {pendingInvites.map((inv) => (
              <li key={inv.id} className="rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-black tracking-[0.15em] tnum">{inv.code}</span>
                    {inv.createdAtMs < Date.now() - 24 * 60 * 60 * 1000 ? (
                      <span className="mt-0.5 inline-block rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-black text-red-400">
                        Expired — create a new code
                      </span>
                    ) : null}
                    <span className="block truncate text-sm font-semibold text-[var(--dim)]">
                      {inv.inviteeName || inv.inviteeEmail
                        ? `For ${[inv.inviteeName, inv.inviteeEmail].filter(Boolean).join(" · ")}`
                        : "Open invite — anyone with the code"}
                      {` · From ${inv.createdByName}`}
                    </span>
                  </span>
                  <button type="button" aria-label={`Copy invite ${inv.code}`} onClick={() => void copyInvite(inv.code)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface)]">
                    <Copy size={15} />
                  </button>
                  <button type="button" aria-label={`Share invite ${inv.code}`} onClick={() => void shareInvite(inv.code)} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface)]">
                    <Share2 size={15} />
                  </button>
                  <button type="button" aria-label={`Cancel invite ${inv.code}`} disabled={revokeInvite.isPending} onClick={() => { setInviteError(""); revokeInvite.mutate({ id: inv.id }); }} className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface)] text-red-400 disabled:opacity-50">
                    <X size={16} />
                  </button>
                </div>
                {copiedCode === inv.code ? <p className="mt-1 text-sm font-bold text-teal-400">Invite message copied.</p> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {acceptedInvites.length > 0 ? (
        <p className="mt-4 text-sm font-semibold text-[var(--dim)]">
          Joined through invites: {acceptedInvites.map((i) => i.acceptedByName ?? "Someone").join(", ")}. The loop is working.
        </p>
      ) : null}
    </>
  );
}

/* ------------------------- Fingerprint sign-in ------------------------- */
/* Passkeys (WebAuthn): a signed-in person can add their device's
   fingerprint or face as a way to sign in, and remove it again. The
   list shows only the caller's own passkeys — the server scopes both
   actions to the caller's account, and a kid's passkey signs them in
   exactly like their password does (the kid view applies after
   sign-in, not at it). The whole section stays hidden on browsers
   that can't do platform authentication, with no error, because the
   password still works. */
function PasskeyManager() {
  const [supported, setSupported] = useState(false);
  const [passkeyName, setPasskeyName] = useState("This device");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingRemoveId, setConfirmingRemoveId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const ok = browserSupportsWebAuthn() && (await platformAuthenticatorIsAvailable());
        if (!cancelled) setSupported(ok);
      } catch {
        if (!cancelled) setSupported(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const passkeysQuery = useQuery({
    queryKey: ["passkeys"],
    queryFn: async () => await api.listPasskeys({}),
    enabled: supported,
  });
  const passkeys = passkeysQuery.data?.passkeys ?? [];

  const removePasskey = useMutation({
    mutationFn: async (args: { id: string }) => await api.removePasskey(args),
    onSuccess: () => {
      setConfirmingRemoveId(null);
      setNote("Fingerprint sign-in removed. Your password still works.");
      setError("");
      void passkeysQuery.refetch();
    },
    onError: (e) => setError(e.message || "Couldn't remove that fingerprint sign-in. Try again."),
  });

  async function addPasskey() {
    const name = passkeyName.trim() || "This device";
    setError("");
    setNote("");
    setBusy(true);
    try {
      const { options } = await api.passkeyRegistrationOptions({});
      const response = await startRegistration({
        optionsJSON: options as PublicKeyCredentialCreationOptionsJSON,
      });
      await api.passkeyRegister({ name, response });
      setNote(`"${name}" added. You can now sign in with your fingerprint or face on this device.`);
      setPasskeyName("This device");
      await passkeysQuery.refetch();
    } catch (err: any) {
      setError(
        err?.name === "NotAllowedError"
          ? "Fingerprint setup was cancelled."
          : err?.message || "Couldn't add that fingerprint sign-in. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!supported) return null;
  return (
    <>
      <p className="text-sm font-semibold text-[var(--dim)]">
        Sign in with your fingerprint or face on this device instead of typing your password. Your
        password keeps working too. This is an extra way in, not a replacement.
      </p>
      {passkeys.length === 0 ? (
        <p className="mt-3 text-sm font-semibold text-[var(--dim)]">No fingerprint sign-in on this login yet.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-[var(--surface-2)] px-3 py-2.5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--surface-3)]" aria-hidden="true">
                <Fingerprint size={18} className="text-[var(--accent)]" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-black">{p.name}</span>
                <span className="block text-sm font-semibold text-[var(--dim)]">
                  Added {new Date(p.createdAtMs).toLocaleDateString()}
                </span>
              </span>
              {confirmingRemoveId === p.id ? (
                <span className="flex shrink-0 items-center gap-1">
                  <button type="button" disabled={removePasskey.isPending} onClick={() => removePasskey.mutate({ id: p.id })} className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-black text-white disabled:opacity-50">Remove</button>
                  <button type="button" onClick={() => setConfirmingRemoveId(null)} className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-bold">Keep</button>
                </span>
              ) : (
                <button type="button" onClick={() => { setConfirmingRemoveId(p.id); setError(""); }} className="shrink-0 rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-red-400">Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-2">
        <input
          value={passkeyName}
          onChange={(e) => setPasskeyName(e.target.value)}
          maxLength={60}
          placeholder="This device"
          aria-label="Name for this fingerprint sign-in"
          className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-bold"
        />
        <button type="button" disabled={busy} onClick={() => void addPasskey()} className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white disabled:opacity-60">
          <Fingerprint size={17} /> {busy ? "Adding…" : "Add fingerprint"}
        </button>
      </div>
      {error ? <p className="mt-2 text-sm font-bold text-red-400">{error}</p> : null}
      {note ? <p className="mt-2 text-sm font-bold text-teal-400">{note}</p> : null}
    </>
  );
}


/* ------------------------------ Family tab ------------------------------ */

function FamilySection({
  data,
  setSheet,
}: {
  data: HubData;
  setSheet: (s: Sheet) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const addMember = useHubMutation((args: { name: string; color: string }) => api.addMember(args));
  const deleteMember = useHubMutation((args: { id: number }) => api.deleteMember(args));
  const today = todayKey();

  // New members keep the auto-assign — the first unused palette color —
  // unless a color is picked below. The color is the person's bar color
  // on bills and events.
  const defaultColor =
    PALETTE.find((c) => !data.members.some((m) => m.color === c.value))?.value ??
    PALETTE[0]?.value ?? "#F97316";
  const effectiveColor = color ?? defaultColor;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Add a name first.");
      return;
    }
    setError("");
    addMember.mutate(
      { name: name.trim(), color: effectiveColor },
      { onSuccess: () => { setName(""); setColor(null); } },
    );
  };

  return (
    <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5" aria-label="Family">
      <h2 className="mb-1 flex items-center gap-2 text-lg font-black">
        <Users size={19} className="text-[var(--accent)]" /> Family
      </h2>
      <p className="mb-3 text-sm font-semibold text-[var(--dim)]">
        People in the household appear as chore assignees and event tags.
      </p>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="member-name" className={labelCls}>Name</label>
          <input
            {...FIELDS.addMember.name}
            id="member-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Alex"
            className={inputCls}
          />
        </div>
        <ColorSwatchPicker value={effectiveColor} onChange={setColor} label="Bar color" />
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          <Plus size={18} strokeWidth={3} /> Add Member
        </button>
      </form>

      {data.members.length === 0 ? (
        <p className="mt-3 text-[var(--dim)]">No family members yet. Add the first person above.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {data.members.map((m) => {
            const upcoming = data.events.filter((e) => e.attendeeIds.includes(m.id) && e.date >= today).length;
            const openChores = data.chores.filter((c) => !c.done && c.assigneeMemberId === m.id).length;
            return (
              <li
                key={m.id}
                className="flex items-center gap-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
              >
                <span
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-lg font-black text-white"
                  aria-hidden="true"
                >
                  {(m.name.trim()[0] ?? "?").toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-black">{m.name}</span>
                  <span className="block text-sm font-semibold text-[var(--dim)]">
                    {upcoming} upcoming event{upcoming === 1 ? "" : "s"} · {openChores} open chore{openChores === 1 ? "" : "s"}
                  </span>
                </span>
                {confirmingId === m.id ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => deleteMember.mutate({ id: m.id })}
                      className="rounded-full bg-red-600 px-3 py-1.5 text-sm font-black text-white"
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingId(null)}
                      className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm font-bold"
                    >
                      Keep
                    </button>
                  </span>
                ) : (
                  <span className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      aria-label={`Edit ${m.name}`}
                      onClick={() => setSheet({ kind: "member", member: m })}
                      className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)]"
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${m.name}`}
                      onClick={() => setConfirmingId(m.id)}
                      className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
                    >
                      <Trash2 size={16} />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------- Sheets -------------------------------- */

// Ref-counted background scroll lock. The hub page scrolls on document.body,
// so setting overflow hidden on body + documentElement freezes the page
// behind any open sheet or pop-up. Each open sheet/pop-up holds one count,
// so stacked sheets (the "Who is attending?" picker over the Add Event
// sheet) don't unlock the page when the top one closes — the count only
// reaches zero when the last one is gone, and the previous overflow values
// are restored then. The sheet's own panel keeps its own overflow-y-auto,
// so tall sheet content still scrolls.
let scrollLockCount = 0;
let savedBodyOverflow = "";
let savedRootOverflow = "";

function lockBackgroundScroll() {
  if (scrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    savedRootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
  }
  scrollLockCount += 1;
}

function unlockBackgroundScroll() {
  if (scrollLockCount === 0) return;
  scrollLockCount -= 1;
  if (scrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    document.documentElement.style.overflow = savedRootOverflow;
  }
}

function useBackgroundScrollLock() {
  useEffect(() => {
    lockBackgroundScroll();
    return () => unlockBackgroundScroll();
  }, []);
}

function SheetShell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useBackgroundScrollLock();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-black/60"
      />
      <div className="hh-sheet relative max-h-[88vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-[var(--surface)] p-5 pb-8 sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-black">{title}</h2>
          <button
            type="button"
            aria-label="Close form"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface-2)]"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function DeleteRow({
  label,
  onDelete,
}: {
  label: string;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="mt-2 flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 px-4 py-2.5 font-black text-red-400"
      >
        <Trash2 size={16} /> {label}
      </button>
    );
  }
  return (
    <div className="mt-2 flex gap-2">
      <button
        type="button"
        onClick={onDelete}
        className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 font-black text-white"
      >
        Confirm delete
      </button>
      <button
        type="button"
        onClick={() => setConfirming(false)}
        className="flex-1 rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black"
      >
        Keep it
      </button>
    </div>
  );
}

function EventSheet({
  data,
  initial,
  presetDate,
  presetTime,
  onClose,
}: {
  data: HubData;
  initial?: HubEvent;
  presetDate?: string;
  presetTime?: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [date, setDate] = useState(() => {
    const d = initial?.date ?? presetDate ?? todayKey();
    // New events can't start in the past: a past preset day opens on today.
    return !initial && d < todayKey() ? todayKey() : d;
  });
  const [time, setTime] = useState(initial?.time ?? presetTime ?? "18:00");
  const [endTime, setEndTime] = useState(initial?.endTime ?? "");
  const [allDay, setAllDay] = useState(initial?.allDay ?? false);
  // Repeat rule: stored once on the event's date; the calendar expands
  // it into an occurrence on every matching day. Editing or deleting
  // always applies to the whole series.
  const initialPattern = (initial?.repeatPattern ?? "none") as EventRepeatPattern;
  const [repeatPattern, setRepeatPattern] = useState<EventRepeatPattern>(
    EVENT_REPEAT_OPTIONS.some((o) => o.value === initialPattern) ? initialPattern : "none",
  );
  const [repeatUntil, setRepeatUntil] = useState(initial?.repeatUntil ?? "");
  // Nobody checked means the whole household.
  const [attendeeIds, setAttendeeIds] = useState<number[]>(initial?.attendeeIds ?? []);
  const [attendeePickerOpen, setAttendeePickerOpen] = useState(false);
  const attendeeSummary =
    attendeeIds.length === 0
      ? "Whole household"
      : data.members
          .filter((m) => attendeeIds.includes(m.id))
          .map((m) => m.name)
          .join(", ") || "Whole household";
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [stagedReminders, setStagedReminders] = useState<number[]>([]);
  const [error, setError] = useState("");
  // The hub save worked but Google refused the mirrored copy — the
  // sheet stays open on this note instead of closing, so the person
  // actually sees it (the hub event itself is safe).
  const [savedNote, setSavedNote] = useState("");
  const qcEvent = useQueryClient();
  const addEvent = useHubMutation((args: Parameters<typeof api.addEvent>[0]) => api.addEvent(args), "Event saved");
  const updateEvent = useHubMutation((args: Parameters<typeof api.updateEvent>[0]) => api.updateEvent(args), "Event saved");
  const deleteEvent = useHubMutation((args: { id: number }) => api.deleteEvent(args));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Give the event a title first.");
      return;
    }
    if (!date || date < todayKey()) {
      setError("Pick today or a future date. Past dates can't be used.");
      return;
    }
    if (!allDay && !time) {
      setError("Pick a time, or mark the event all day.");
      return;
    }
    if (!allDay && endTime && time && endTime <= time) {
      setError("The end time has to be after the start time.");
      return;
    }
    if (repeatPattern !== "none" && repeatUntil && repeatUntil < date) {
      setError("The repeat end date can't be before the event date.");
      return;
    }
    const payload = {
      title: title.trim(),
      date,
      time: allDay ? null : time,
      endTime: allDay || !endTime ? null : endTime,
      allDay,
      attendeeIds,
      notes: notes.trim(),
      repeatPattern,
      repeatUntil: repeatPattern === "none" ? null : repeatUntil || null,
    };
    if (initial) {
      try {
        const res = (await updateEvent.mutateAsync({ id: initial.id, ...payload })) as {
          ok: boolean;
          googleSyncError?: string | null;
        };
        if (res.googleSyncError) {
          setSavedNote(`Saved in the hub, but Google didn't get the copy: ${res.googleSyncError}`);
          return;
        }
        onClose();
      } catch {
        /* mutation error is surfaced by the global notice */
      }
    } else {
      try {
        const res = (await addEvent.mutateAsync(payload)) as { id: number; googleSyncError?: string | null };
        if (stagedReminders.length > 0) {
          await createStagedReminders("event", String(res.id), stagedReminders);
          void qcEvent.invalidateQueries({ queryKey: ["hub"] });
        }
        if (res.googleSyncError) {
          setSavedNote(`Saved in the hub, but Google didn't get the copy: ${res.googleSyncError}`);
          return;
        }
        onClose();
      } catch {
        /* mutation error is surfaced by the global notice */
      }
    }
  };

  if (savedNote) {
    return (
      <SheetShell title={initial ? "Edit Event" : "Add Event"} onClose={onClose}>
        <p className="font-bold">{savedNote}</p>
        <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
          The hub copy is fine. Check the Google Calendar section in Settings if it keeps happening.
        </p>
        <button
          type="button"
          onClick={onClose}
          className="mt-3 w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white"
        >
          Done
        </button>
      </SheetShell>
    );
  }

  return (
    <>
    <SheetShell title={initial ? "Edit Event" : "Add Event"} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="ev-title" className={labelCls}>Title</label>
          <input
            {...FIELDS.addEvent.title}
            id="ev-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Soccer practice, dentist, date night…"
            className={inputCls}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="ev-date" className={labelCls}>Date</label>
            <input id="ev-date" type="date" min={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="ev-time" className={labelCls}>Time</label>
            <input id="ev-time" type="time" value={time} disabled={allDay} onChange={(e) => setTime(e.target.value)} className={`${inputCls} disabled:opacity-50`} />
            <label htmlFor="ev-end-time" className={`${labelCls} mt-2`}>Ends (optional)</label>
            <div className="flex items-center gap-1">
              <input id="ev-end-time" type="time" value={endTime} disabled={allDay} onChange={(e) => setEndTime(e.target.value)} className={`${inputCls} disabled:opacity-50`} />
              {endTime ? (
                <button
                  type="button"
                  aria-label="Clear end time"
                  onClick={() => setEndTime("")}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--surface-2)] text-[var(--dim)]"
                >
                  <X size={16} />
                </button>
              ) : null}
            </div>
            <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-sm font-bold">
              <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
              All day
            </label>
          </div>
        </div>
        <div>
          <label htmlFor="ev-repeat" className={labelCls}>Repeats</label>
          <select
            id="ev-repeat"
            value={repeatPattern}
            onChange={(e) => setRepeatPattern(e.target.value as EventRepeatPattern)}
            className={inputCls}
          >
            {EVENT_REPEAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          {repeatPattern !== "none" ? (
            <div className="mt-2">
              <label htmlFor="ev-repeat-until" className={labelCls}>Until (optional — leave blank to repeat forever)</label>
              <input
                id="ev-repeat-until"
                type="date"
                min={date}
                value={repeatUntil}
                onChange={(e) => setRepeatUntil(e.target.value)}
                className={inputCls}
              />
              <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                {eventRepeatLabel({ repeatPattern })}. Changes apply to all dates, and deleting it deletes the whole series.
              </p>
            </div>
          ) : null}
        </div>
        <div>
          <span className={labelCls}>Who is attending?</span>
          <button
            type="button"
            onClick={() => setAttendeePickerOpen(true)}
            className="flex w-full items-center justify-between gap-2 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 text-left font-bold"
          >
            <span className="min-w-0 truncate">{attendeeSummary}</span>
            <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
          </button>
        </div>
        <div>
          <label htmlFor="ev-notes" className={labelCls}>Notes (optional)</label>
          <input
            {...FIELDS.addEvent.notes}
            id="ev-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anything to remember…"
            className={inputCls}
          />
        </div>
        {initial ? (
          <PersistedRemindersField data={data} itemType="event" itemKey={String(initial.id)} />
        ) : (
          <StagedRemindersField value={stagedReminders} onChange={setStagedReminders} />
        )}
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          {initial ? "Save Changes" : "Add Event"}
        </button>
        {initial ? (
          <DeleteRow
            label="Delete event"
            onDelete={() => {
              void (async () => {
                try {
                  const res = (await deleteEvent.mutateAsync({ id: initial.id })) as {
                    ok: boolean;
                    googleSyncError?: string | null;
                  };
                  if (res.googleSyncError) {
                    setSavedNote(`Deleted from the hub, but Google still has the copy: ${res.googleSyncError}`);
                    return;
                  }
                  onClose();
                } catch {
                  /* mutation error is surfaced by the global notice */
                }
              })();
            }}
          />
        ) : null}
      </form>
    </SheetShell>
    {attendeePickerOpen ? (
      <SheetShell title="Who is attending?" onClose={() => setAttendeePickerOpen(false)}>
        <div className="flex flex-col gap-1.5">
          <label className="flex cursor-pointer items-center gap-2 font-bold">
            <input type="checkbox" checked={attendeeIds.length === 0} onChange={() => setAttendeeIds([])} />
            Whole household
          </label>
          {data.members.map((m) => (
            <label key={m.id} className="flex cursor-pointer items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={attendeeIds.includes(m.id)}
                onChange={() =>
                  setAttendeeIds((prev) =>
                    prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                  )
                }
              />
              {m.name}
            </label>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setAttendeePickerOpen(false)}
          className="mt-4 w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white"
        >
          Done
        </button>
      </SheetShell>
    ) : null}
    </>
  );
}

function ChoreSheet({
  data,
  initial,
  presetDate,
  onClose,
}: {
  data: HubData;
  initial?: Chore;
  presetDate?: string;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [assignee, setAssignee] = useState<string>(
    initial?.assigneeMemberId ? String(initial.assigneeMemberId) : "",
  );
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? presetDate ?? todayKey());
  const [priority, setPriority] = useState<"low" | "normal" | "high">(initial?.priority ?? "normal");
  const [recurrence, setRecurrence] = useState<Chore["recurrence"]>(initial?.recurrence ?? "none");
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>(() =>
    initial ? parseRecurrenceDays(initial.recurrenceDays) : [],
  );
  const [recurrenceIntervalDays, setRecurrenceIntervalDays] = useState<string>(
    initial?.recurrenceIntervalDays ? String(initial.recurrenceIntervalDays) : "2",
  );
  const [stagedReminders, setStagedReminders] = useState<number[]>([]);
  const [error, setError] = useState("");
  const qcChore = useQueryClient();
  const addChore = useHubMutation((args: Parameters<typeof api.addChore>[0]) => api.addChore(args));
  const updateChore = useHubMutation((args: Parameters<typeof api.updateChore>[0]) => api.updateChore(args));
  const deleteChore = useHubMutation((args: { id: number }) => api.deleteChore(args));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Give the chore a title first.");
      return;
    }
    if (!dueDate || dueDate < todayKey()) {
      setError("Pick today or a future due date. Past dates can't be used.");
      return;
    }
    if (recurrence === "custom_days" && recurrenceDays.length === 0) {
      setError("Pick at least one day of the week for this chore to repeat on.");
      return;
    }
    if (recurrence === "every_n_days") {
      const n = Number(recurrenceIntervalDays);
      if (!Number.isInteger(n) || n < 2 || n > 365) {
        setError("Set a repeat interval between 2 and 365 days.");
        return;
      }
    }
    const payload = {
      title: title.trim(),
      assigneeMemberId: assignee ? Number(assignee) : null,
      dueDate,
      priority,
      recurrence,
      recurrenceDays:
        recurrence === "custom_days"
          ? [...recurrenceDays].sort((a, b) => a - b).join(",")
          : null,
      recurrenceIntervalDays:
        recurrence === "every_n_days" ? Number(recurrenceIntervalDays) : null,
    };
    if (initial) {
      updateChore.mutate({ id: initial.id, ...payload }, { onSuccess: onClose });
    } else {
      try {
        const res = (await addChore.mutateAsync(payload)) as { id: number };
        if (stagedReminders.length > 0) {
          await createStagedReminders("chore", String(res.id), stagedReminders);
          void qcChore.invalidateQueries({ queryKey: ["hub"] });
        }
        onClose();
      } catch {
        /* surfaced by the global notice */
      }
    }
  };

  return (
    <SheetShell title={initial ? "Edit Chore" : "Add Chore"} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="ch-title" className={labelCls}>Chore</label>
          <input
            {...FIELDS.addChore.title}
            id="ch-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Empty the dishwasher, mow the lawn…"
            className={inputCls}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="ch-who" className={labelCls}>Assigned to</label>
            <select id="ch-who" value={assignee} onChange={(e) => setAssignee(e.target.value)} className={inputCls}>
              <option value="">Anyone</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ch-due" className={labelCls}>Due date</label>
            <input id="ch-due" type="date" min={todayKey()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
          </div>
        </div>
        <div>
          <span className={labelCls}>Priority</span>
          <div className="flex gap-2" role="group" aria-label="Chore priority">
            {(["low", "normal", "high"] as const).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={priority === p}
                onClick={() => setPriority(p)}
                className={`flex-1 rounded-xl px-3 py-2 font-black capitalize ${
                  priority === p ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">Chore reminders ring from 9:00 AM on the due date.</p>
        </div>
        <div>
          <label htmlFor="ch-repeat" className={labelCls}>Repeats</label>
          <select
            id="ch-repeat"
            value={recurrence}
            onChange={(e) => setRecurrence(e.target.value as Chore["recurrence"])}
            className={inputCls}
          >
            {CHORE_RECURRENCE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          {recurrence === "custom_days" ? (
            <div className="mt-2">
              <span className="mb-1 block text-sm font-bold text-[var(--dim)]">Repeat on these days</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Days of the week this chore repeats on">
                {WEEKDAY_LABELS.map((label, idx) => {
                  const on = recurrenceDays.includes(idx);
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      aria-label={`Repeat on ${label}`}
                      onClick={() =>
                        setRecurrenceDays((prev) =>
                          on ? prev.filter((d) => d !== idx) : [...prev, idx],
                        )
                      }
                      className={`rounded-full px-3 py-1.5 text-sm font-black ${
                        on ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                Checking it off schedules the next one on the next picked day.
              </p>
            </div>
          ) : recurrence === "every_n_days" ? (
            <div className="mt-2 flex items-center gap-2">
              <label htmlFor="ch-repeat-days" className="text-sm font-bold text-[var(--dim)]">Every</label>
              <input
                {...FIELDS.addChore.recurrenceIntervalDays}
                id="ch-repeat-days"
                type="number"
                value={recurrenceIntervalDays}
                onChange={(e) => setRecurrenceIntervalDays(e.target.value)}
                className={`${inputCls} w-24`}
              />
              <span className="text-sm font-bold text-[var(--dim)]">days</span>
            </div>
          ) : recurrence !== "none" ? (
            <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[var(--dim)]">
              <Repeat size={14} aria-hidden="true" />
              Checking it off schedules the next one automatically. This one stays in Done.
            </p>
          ) : null}
        </div>
        {initial ? (
          <PersistedRemindersField data={data} itemType="chore" itemKey={String(initial.id)} />
        ) : (
          <StagedRemindersField value={stagedReminders} onChange={setStagedReminders} />
        )}
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          {initial ? "Save Changes" : "Add Chore"}
        </button>
        {initial ? (
          <DeleteRow label="Delete chore" onDelete={() => deleteChore.mutate({ id: initial.id }, { onSuccess: onClose })} />
        ) : null}
      </form>
    </SheetShell>
  );
}

function MealSheet({
  data,
  date,
  slot,
  onClose,
}: {
  data: HubData;
  date: string;
  slot: MealSlot;
  onClose: () => void;
}) {
  const existing = data.meals.find((m) => m.date === date && m.slot === slot);
  const [dish, setDish] = useState(existing?.dish ?? "");
  const [stagedReminders, setStagedReminders] = useState<number[]>([]);
  const [error, setError] = useState("");
  const qcMeal = useQueryClient();
  const setMeal = useHubMutation((args: { date: string; slot: MealSlot; dish: string }) => api.setMeal(args), "Meal saved");
  const clearMeal = useHubMutation((args: { date: string; slot: MealSlot }) => api.clearMeal(args));
  const slotLabel = MEAL_SLOTS.find((s) => s.slot === slot)?.label ?? slot;
  const mealKey = `${date}:${slot}`;
  const isPastDate = date < todayKey();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (isPastDate) {
      setError("Meals can only be added or edited for today and future dates. Past dates can't be used.");
      return;
    }
    if (!dish.trim()) {
      setError("Type a dish first, or clear the slot below.");
      return;
    }
    if (existing) {
      setMeal.mutate({ date, slot, dish: dish.trim() }, { onSuccess: onClose });
    } else {
      try {
        await setMeal.mutateAsync({ date, slot, dish: dish.trim() });
        if (stagedReminders.length > 0) {
          await createStagedReminders("meal", mealKey, stagedReminders);
          void qcMeal.invalidateQueries({ queryKey: ["hub"] });
        }
        onClose();
      } catch {
        /* surfaced by the global notice */
      }
    }
  };

  return (
    <SheetShell title={`${slotLabel} — ${formatDayShort(date)}`} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="meal-dish" className={labelCls}>What&apos;s cooking?</label>
          <input
            {...FIELDS.setMeal.dish}
            id="meal-dish"
            value={dish}
            onChange={(e) => setDish(e.target.value)}
            placeholder="Lemon herb salmon, taco Tuesday…"
            className={inputCls}
          />
        </div>
        {isPastDate ? (
          <p className="text-sm font-bold text-red-400">
            This date is in the past. Meals can only be added or edited for today and future dates.
            {existing ? " You can still clear this meal below." : ""}
          </p>
        ) : existing ? (
          <PersistedRemindersField data={data} itemType="meal" itemKey={mealKey} />
        ) : (
          <StagedRemindersField value={stagedReminders} onChange={setStagedReminders} />
        )}
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" disabled={isPastDate} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white disabled:opacity-50">
          Save Meal
        </button>
        {existing ? (
          <DeleteRow
            label="Clear this meal"
            onDelete={() => clearMeal.mutate({ date, slot }, { onSuccess: onClose })}
          />
        ) : null}
      </form>
    </SheetShell>
  );
}

function MemberSheet({
  initial,
  members,
  onClose,
}: {
  initial: Member;
  members: Member[];
  onClose: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const [error, setError] = useState("");
  const updateMember = useHubMutation((args: { id: number; name: string; color: string }) =>
    api.updateMember(args),
  );
  const deleteMember = useHubMutation((args: { id: number }) => api.deleteMember(args));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("A member needs a name.");
      return;
    }
    updateMember.mutate({ id: initial.id, name: name.trim(), color }, { onSuccess: onClose });
  };

  return (
    <SheetShell title={`Edit ${initial.name}`} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="mem-name" className={labelCls}>Name</label>
          <input
            {...FIELDS.addMember.name}
            id="mem-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </div>
        <ColorSwatchPicker value={color} onChange={setColor} label="Bar color" />
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          Save Changes
        </button>
        <DeleteRow
          label="Remove from household"
          onDelete={() => deleteMember.mutate({ id: initial.id }, { onSuccess: onClose })}
        />
      </form>
    </SheetShell>
  );
}

function SplitToggle({
  shared,
  onChange,
}: {
  shared: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div>
      <span className={labelCls}>How is it split?</span>
      <div className="flex gap-2" role="group" aria-label="Personal or shared split">
        <button
          type="button"
          aria-pressed={!shared}
          onClick={() => onChange(false)}
          className={`flex-1 rounded-xl px-3 py-2 font-black ${
            !shared ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"
          }`}
        >
          Personal
        </button>
        <button
          type="button"
          aria-pressed={shared}
          onClick={() => onChange(true)}
          className={`flex-1 rounded-xl px-3 py-2 font-black ${
            shared ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"
          }`}
        >
          Shared split
        </button>
      </div>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
        {shared
          ? "Split equally across everyone in the household."
          : "Counts in full for the person selected."}
      </p>
    </div>
  );
}

function ExpenseSheet({
  data,
  initial,
  onClose,
}: {
  data: HubData;
  initial?: Expense;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [amount, setAmount] = useState(
    initial ? (initial.amountCents / 100).toFixed(2) : "",
  );
  const [category, setCategory] = useState(initial?.category ?? EXPENSE_CATEGORIES[0] ?? "Groceries");
  const [date, setDate] = useState(() => {
    const d = initial?.date ?? todayKey();
    return !initial && d < todayKey() ? todayKey() : d;
  });
  const [memberId, setMemberId] = useState<string>(
    initial?.memberId ? String(initial.memberId) : "",
  );
  const [shared, setShared] = useState(initial?.shared ?? false);
  const [error, setError] = useState("");
  const addExpense = useHubMutation((args: Parameters<typeof api.addExpense>[0]) => api.addExpense(args));
  const updateExpense = useHubMutation((args: Parameters<typeof api.updateExpense>[0]) => api.updateExpense(args));
  const deleteExpense = useHubMutation((args: { id: number }) => api.deleteExpense(args));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const dollars = Number.parseFloat(amount);
    if (!label.trim()) {
      setError("Give the expense a label first.");
      return;
    }
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setError("Enter an amount greater than $0.");
      return;
    }
    if (!shared && data.members.length > 0 && !memberId) {
      setError("Pick whose expense this is, or switch to Shared split.");
      return;
    }
    if (!date || date < todayKey()) {
      setError("Pick today or a future date. Past dates can't be used.");
      return;
    }
    const payload = {
      label: label.trim(),
      amountCents: Math.round(dollars * 100),
      category,
      date,
      memberId: shared ? (memberId ? Number(memberId) : null) : memberId ? Number(memberId) : null,
      shared,
    };
    if (initial) {
      updateExpense.mutate({ id: initial.id, ...payload }, { onSuccess: onClose });
    } else {
      addExpense.mutate(payload, { onSuccess: onClose });
    }
  };

  return (
    <SheetShell title={initial ? "Edit Expense" : "Add Expense"} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="exp2-label" className={labelCls}>What was it?</label>
          <input
            {...FIELDS.addExpense.label}
            id="exp2-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Weekly groceries, plumber, movie night…"
            className={inputCls}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="exp2-amount" className={labelCls}>Amount ($)</label>
            <input
              id="exp2-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="exp2-category" className={labelCls}>Category</label>
            <select
              id="exp2-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={inputCls}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="exp2-date" className={labelCls}>Date</label>
            <input
              id="exp2-date"
              type="date"
              min={todayKey()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="exp2-who" className={labelCls}>{shared ? "Paid by (optional)" : "Whose expense?"}</label>
            <select
              id="exp2-who"
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              className={inputCls}
            >
              <option value="">{shared ? "Household" : "Select a person…"}</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>
        </div>
        <SplitToggle shared={shared} onChange={setShared} />
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          {initial ? "Save Changes" : "Add Expense"}
        </button>
        {initial ? (
          <DeleteRow
            label="Delete expense"
            onDelete={() => deleteExpense.mutate({ id: initial.id }, { onSuccess: onClose })}
          />
        ) : null}
      </form>
    </SheetShell>
  );
}

function BillSheet({
  data,
  initial,
  onClose,
}: {
  data: HubData;
  initial?: Bill;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [amount, setAmount] = useState(
    initial ? (initial.amountCents / 100).toFixed(2) : "",
  );
  const [category, setCategory] = useState(initial?.category ?? "Bills");
  const [memberId, setMemberId] = useState<string>(
    initial?.memberId ? String(initial.memberId) : "",
  );
  const [shared, setShared] = useState(initial?.shared ?? true);
  // Per-bill split for shared bills: each member's percent share.
  // Editing a bill with saved splits prefills them (a member with no
  // row pays 0%); otherwise the split starts equal. Personal bills
  // don't use splits.
  // Split percents are kept as the raw typed text (not numbers) so the
  // field can sit empty while typing — a numeric state snaps an emptied
  // field back to 0, and the next digits land after that 0.
  const [splits, setSplits] = useState<Record<number, string>>(() => {
    const init: Record<number, string> = {};
    const equal = equalSplitPercents(data.members.length);
    const hasRows = !!initial?.shared && (initial.splits?.length ?? 0) > 0;
    data.members.forEach((m, i) => {
      init[m.id] = String(
        hasRows
          ? (initial.splits?.find((s) => s.memberId === m.id)?.percent ?? 0)
          : (equal[i] ?? 0),
      );
    });
    return init;
  });
  const splitPct = (id: number) => Number.parseInt(splits[id] ?? "", 10) || 0;
  const splitTotal = data.members.reduce((n, m) => n + splitPct(m.id), 0);
  const [dueDay, setDueDay] = useState<string>(initial?.dueDay ? String(initial.dueDay) : "");
  const [reminderTime, setReminderTime] = useState<string>(initial?.reminderTime ?? "09:00");
  const [startMonth, setStartMonth] = useState<string>(
    initial ? billStartMonth(initial) : monthOf(todayKey()),
  );
  // How often the bill recurs. Monthly is the old behavior; weekly,
  // every 2 weeks, and every N days step forward from the due date in
  // the starting month.
  const [frequency, setFrequency] = useState<BillFrequency>(
    initial ? billFrequency(initial) : "monthly",
  );
  const [frequencyDays, setFrequencyDays] = useState<string>(
    initial?.frequencyDays ? String(initial.frequencyDays) : "10",
  );
  // The amount label follows the frequency.
  const amountLabel =
    frequency === "once"
      ? "Amount ($)"
      : frequency === "weekly"
      ? "Amount ($/wk)"
      : frequency === "biweekly"
        ? "Amount ($/2 wks)"
        : frequency === "every_x_days"
          ? `Amount ($/${frequencyDays || "X"} days)`
          : frequency === "yearly"
            ? "Amount ($/yr)"
            : "Amount ($/mo)";
  // Starting month is picked with two dropdowns (month + year). Years run
  // from the bill's own start year (so editing an old bill still shows
  // it) through 10 years out; past months in the current year are
  // disabled in the month list (the submit check still guards them).
  const thisMonthKey = monthOf(todayKey());
  const thisYear = Number(thisMonthKey.slice(0, 4));
  const thisMonthNum = Number(thisMonthKey.slice(5, 7));
  const startYearNum = Number(startMonth.slice(0, 4));
  const firstYear = Math.min(thisYear, Number.isFinite(startYearNum) ? startYearNum : thisYear);
  const startYearOptions = Array.from(
    { length: thisYear + 10 - firstYear + 1 },
    (_, i) => firstYear + i,
  );
  const [stagedReminders, setStagedReminders] = useState<number[]>([]);
  const [error, setError] = useState("");
  const qcBill = useQueryClient();
  const addBill = useHubMutation((args: Parameters<typeof api.addBill>[0]) => api.addBill(args));
  const updateBill = useHubMutation((args: Parameters<typeof api.updateBill>[0]) => api.updateBill(args));
  const deleteBill = useHubMutation((args: { id: number }) => api.deleteBill(args));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const dollars = Number.parseFloat(amount);
    if (!name.trim()) {
      setError("Give the bill a name first.");
      return;
    }
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setError("Enter an amount greater than $0.");
      return;
    }
    if (!shared && data.members.length > 0 && !memberId) {
      setError("Pick whose bill this is, or switch to Shared split.");
      return;
    }
    const due = dueDay ? Number(dueDay) : null;
    if (due == null || !Number.isInteger(due) || due < 1 || due > 31) {
      setError("Enter a due day from 1 to 31.");
      return;
    }
    const freqDays = frequency === "every_x_days" ? Number(frequencyDays) : null;
    if (
      frequency === "every_x_days" &&
      (freqDays == null || !Number.isInteger(freqDays) || freqDays < 1)
    ) {
      setError("Enter how many days between bills (at least 1).");
      return;
    }
    if (reminderTime && !/^\d{2}:\d{2}$/.test(reminderTime)) {
      setError("Pick a reminder time.");
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(startMonth)) {
      setError("Pick the month this bill starts.");
      return;
    }
    // A bill that already started keeps its original starting month when
    // editing other fields; choosing a new starting month must be this
    // month or later — past months aren't selectable for a new start.
    if (
      startMonth < monthOf(todayKey()) &&
      (!initial || startMonth !== billStartMonth(initial))
    ) {
      setError("Pick this month or a future month. Bills can't start in the past.");
      return;
    }
    if (shared && splitTotal !== 100) {
      setError("Split percentages must add up to 100%.");
      return;
    }
    const payload = {
      name: name.trim(),
      amountCents: Math.round(dollars * 100),
      category,
      memberId: memberId ? Number(memberId) : null,
      shared,
      dueDay: due,
      reminderTime: reminderTime || null,
      startMonth,
      frequency,
      frequencyDays: freqDays,
      splits: shared
        ? data.members.map((m) => ({ memberId: m.id, percent: splitPct(m.id) }))
        : [],
    };
    if (initial) {
      updateBill.mutate({ id: initial.id, ...payload }, { onSuccess: onClose });
    } else {
      try {
        const res = (await addBill.mutateAsync(payload)) as { id: number };
        if (stagedReminders.length > 0) {
          await createStagedReminders("bill", String(res.id), stagedReminders);
          void qcBill.invalidateQueries({ queryKey: ["hub"] });
        }
        onClose();
      } catch {
        /* surfaced by the global notice */
      }
    }
  };

  return (
    <SheetShell title={initial ? "Edit Bill" : "Add Recurring Bill"} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <SplitToggle shared={shared} onChange={setShared} />
        <div>
          <label htmlFor="bill-name" className={labelCls}>Bill name</label>
          <input
            {...FIELDS.addBill.name}
            id="bill-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Rent, electric, internet, gym…"
            className={inputCls}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="bill-amount" className={labelCls}>{amountLabel}</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-bold text-[var(--dim)]" aria-hidden="true">$</span>
              <input
                id="bill-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className={`${inputCls} pl-7`}
              />
            </div>
          </div>
          <div>
            <label htmlFor="bill-due" className={labelCls}>Due day</label>
            <input
              id="bill-due"
              inputMode="numeric"
              value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
              placeholder="1–31"
              className={inputCls}
            />
          </div>
        </div>
        <div className={shared && data.members.length > 0 ? "grid grid-cols-2 gap-3" : ""}>
          <div>
            <label htmlFor="bill-reminder-time" className={labelCls}>Reminder time</label>
            <input
              id="bill-reminder-time"
              type="time"
              value={reminderTime}
              onChange={(e) => setReminderTime(e.target.value)}
              className={inputCls}
            />
            <div className="mt-3">
              <label htmlFor="bill-frequency" className={labelCls}>Frequency</label>
              <select
                id="bill-frequency"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as BillFrequency)}
                className={inputCls}
              >
                {BILL_FREQUENCIES.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
              {frequency === "every_x_days" ? (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-sm font-bold text-[var(--dim)]">Every</span>
                  <input
                    id="bill-frequency-days"
                    inputMode="numeric"
                    value={frequencyDays}
                    onChange={(e) => setFrequencyDays(e.target.value.replace(/[^0-9]/g, ""))}
                    onBlur={(e) => {
                      const v = Number.parseInt(e.target.value, 10);
                      setFrequencyDays(String(Number.isFinite(v) && v >= 1 ? v : 10));
                    }}
                    aria-label="Days between bills"
                    className={`${inputCls} w-20 text-right`}
                  />
                  <span className="text-sm font-bold text-[var(--dim)]">days</span>
                </div>
              ) : null}
            </div>
          </div>
          {shared && data.members.length > 0 ? (
            <div>
              <span className={labelCls}>Who pays what?</span>
              <div className="flex flex-col gap-2">
                {data.members.map((m) => (
                  <div key={m.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{m.name.split(" ")[0]}</span>
                    <span className="w-16 shrink-0">
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label={`${m.name} pays percent`}
                        value={splits[m.id] ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value.replace(/[^0-9]/g, "");
                          setSplits((prev) => ({ ...prev, [m.id]: raw }));
                        }}
                        onBlur={(e) => {
                          const v = Number.parseInt(e.target.value, 10);
                          setSplits((prev) => ({
                            ...prev,
                            [m.id]: String(
                              Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 0,
                            ),
                          }));
                        }}
                        className={`${inputCls} text-right`}
                      />
                    </span>
                    <span className="shrink-0 text-sm font-bold text-[var(--dim)]">%</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span
                  className={`text-sm font-bold ${splitTotal === 100 ? "text-[var(--dim)]" : "text-red-400"}`}
                >
                  Total: {splitTotal}%
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const equal = equalSplitPercents(data.members.length);
                    const next: Record<number, string> = {};
                    data.members.forEach((m, i) => {
                      next[m.id] = String(equal[i] ?? 0);
                    });
                    setSplits(next);
                  }}
                  className="text-sm font-bold text-[var(--accent)]"
                >
                  Split equally
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <div>
          <span className={labelCls}>Starting month</span>
          <div className="grid grid-cols-2 gap-3">
            <select
              id="bill-start-month"
              aria-label="Starting month"
              value={startMonth.slice(5, 7)}
              onChange={(e) => setStartMonth(`${startMonth.slice(0, 4)}-${e.target.value}`)}
              className={inputCls}
            >
              {MONTH_LONG.map((name, i) => {
                const mm = String(i + 1).padStart(2, "0");
                return (
                  <option
                    key={mm}
                    value={mm}
                    disabled={startYearNum === thisYear && i + 1 < thisMonthNum}
                  >
                    {name}
                  </option>
                );
              })}
            </select>
            <select
              id="bill-start-year"
              aria-label="Starting year"
              value={startMonth.slice(0, 4)}
              onChange={(e) => setStartMonth(`${e.target.value}-${startMonth.slice(5, 7)}`)}
              className={inputCls}
            >
              {startYearOptions.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="bill-category" className={labelCls}>Category</label>
            <select
              id="bill-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={inputCls}
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="bill-who" className={labelCls}>{shared ? "Paid by (optional)" : "Whose bill?"}</label>
            <select
              id="bill-who"
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              className={inputCls}
            >
              <option value="">{shared ? "Household" : "Select a person…"}</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </div>
        </div>
        {dueDay ? (
          initial ? (
            <PersistedRemindersField data={data} itemType="bill" itemKey={String(initial.id)} />
          ) : (
            <StagedRemindersField value={stagedReminders} onChange={setStagedReminders} />
          )
        ) : (
          <p className="text-sm font-semibold text-[var(--dim)]">Add a due day above to set reminders for this bill. They ring on each due date at the reminder time.</p>
        )}
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          {initial ? "Save Changes" : "Add Bill"}
        </button>
        {initial ? (
          <DeleteRow
            label="Delete bill"
            onDelete={() => deleteBill.mutate({ id: initial.id }, { onSuccess: onClose })}
          />
        ) : null}
      </form>
    </SheetShell>
  );
}

function CapsSheet({
  data,
  onClose,
}: {
  data: HubData;
  onClose: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const c of data.categoryCaps) init[c.category] = (c.capCents / 100).toFixed(2);
    return init;
  });
  const [error, setError] = useState("");
  const setCap = useHubMutation((args: { category: string; capCents: number }) =>
    api.setCategoryCap(args),
  );
  const deleteCap = useHubMutation((args: { category: string }) => api.deleteCategoryCap(args));

  const save = async (category: string) => {
    const raw = (drafts[category] ?? "").trim();
    if (raw === "") {
      if (data.categoryCaps.some((c) => c.category === category)) {
        await deleteCap.mutateAsync({ category });
      }
      return;
    }
    const dollars = Number.parseFloat(raw);
    if (!Number.isFinite(dollars) || dollars < 0) {
      setError(`Enter a valid cap for ${category}, or clear it to remove the cap.`);
      throw new Error("invalid cap");
    }
    await setCap.mutateAsync({ category, capCents: Math.round(dollars * 100) });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      for (const cat of EXPENSE_CATEGORIES) {
        const current = data.categoryCaps.find((c) => c.category === cat);
        const currentStr = current ? (current.capCents / 100).toFixed(2) : "";
        if ((drafts[cat] ?? "") !== currentStr) await save(cat);
      }
      onClose();
    } catch {
      /* error already shown */
    }
  };

  return (
    <SheetShell title="Edit Category Caps" onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <p className="text-sm font-semibold text-[var(--dim)]">
          Set a monthly cap per category. Leave a field blank for no cap.
        </p>
        {EXPENSE_CATEGORIES.map((cat) => {
          const spentThisMonth = data.expenses
            .filter((x) => x.category === cat && monthOf(x.date) === monthOf(todayKey()))
            .reduce((n, x) => n + x.amountCents, 0);
          return (
            <div key={cat} className="flex items-center gap-3">
              <span className="w-24 shrink-0 font-bold">{cat}</span>
              <span className="w-24 shrink-0 text-sm font-semibold text-[var(--dim)] tnum">
                {moneyExact(spentThisMonth)} spent
              </span>
              <input
                aria-label={`Monthly cap for ${cat} in dollars`}
                inputMode="decimal"
                value={drafts[cat] ?? ""}
                onChange={(e) =>
                  setDrafts((d) => ({ ...d, [cat]: e.target.value }))
                }
                placeholder="No cap"
                className={inputCls}
              />
            </div>
          );
        })}
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">
          Save Caps
        </button>
      </form>
    </SheetShell>
  );
}

function VehicleSheet({
  initial,
  onClose,
}: {
  initial?: Vehicle;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [year, setYear] = useState(initial?.year ? String(initial.year) : "");
  const [make, setMake] = useState(initial?.make ?? "");
  const [model, setModel] = useState(initial?.model ?? "");
  const [mileage, setMileage] = useState(initial?.mileage != null ? String(initial.mileage) : "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState("");
  const addVehicle = useHubMutation((args: Parameters<typeof api.addVehicle>[0]) => api.addVehicle(args));
  const updateVehicle = useHubMutation((args: Parameters<typeof api.updateVehicle>[0]) => api.updateVehicle(args));
  const deleteVehicle = useHubMutation((args: { id: number }) => api.deleteVehicle(args));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Give the vehicle a name first, e.g. My Camry or Family SUV."); return; }
    const yr = year.trim() ? Number(year) : null;
    if (yr != null && (!Number.isInteger(yr) || yr < 1950 || yr > 2100)) { setError("Enter a valid year between 1950 and 2100, or leave it blank."); return; }
    const mi = mileage.trim() ? Number(mileage.replace(/,/g, "")) : null;
    if (mi != null && (!Number.isFinite(mi) || mi < 0)) { setError("Enter a mileage of 0 or more, or leave it blank."); return; }
    setError("");
    const payload = { name: name.trim(), year: yr, make: make.trim(), model: model.trim(), mileage: mi != null ? Math.round(mi) : null, notes: notes.trim() };
    if (initial) updateVehicle.mutate({ id: initial.id, ...payload }, { onSuccess: onClose });
    else addVehicle.mutate(payload, { onSuccess: onClose });
  };

  return (
    <SheetShell title={initial ? "Edit Vehicle" : "Add Vehicle"} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="veh-name" className={labelCls}>Vehicle name / nickname</label>
          <input {...FIELDS.addVehicle.name} id="veh-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. My Accord, Work Truck, Family SUV" className={inputCls} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div><label htmlFor="veh-year" className={labelCls}>Year</label><input id="veh-year" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2021" className={inputCls} /></div>
          <div><label htmlFor="veh-make" className={labelCls}>Make</label><input {...FIELDS.addVehicle.make} id="veh-make" value={make} onChange={(e) => setMake(e.target.value)} placeholder="Honda" className={inputCls} /></div>
          <div><label htmlFor="veh-model" className={labelCls}>Model</label><input {...FIELDS.addVehicle.model} id="veh-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Accord" className={inputCls} /></div>
        </div>
        <div>
          <label htmlFor="veh-mileage" className={labelCls}>Current mileage (optional)</label>
          <input id="veh-mileage" inputMode="numeric" value={mileage} onChange={(e) => setMileage(e.target.value)} placeholder="e.g. 84200" className={inputCls} />
          <p className="mt-1 flex items-center gap-1 text-sm font-semibold text-[var(--dim)]"><Gauge size={13} /> Helps you see when mileage-based service is coming due.</p>
        </div>
        <div>
          <label htmlFor="veh-notes" className={labelCls}>Notes (optional)</label>
          <input {...FIELDS.addVehicle.notes} id="veh-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Trim, plate, VIN last 4, shop name…" className={inputCls} />
        </div>
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">{initial ? "Save Changes" : "Add Vehicle"}</button>
        {initial ? <DeleteRow label="Delete vehicle & its service" onDelete={() => deleteVehicle.mutate({ id: initial.id }, { onSuccess: onClose })} /> : null}
      </form>
    </SheetShell>
  );
}

function AutoTaskSheet({
  data,
  initial,
  presetVehicleId,
  presetDate,
  onClose,
}: {
  data: HubData;
  initial?: AutoTask;
  presetVehicleId?: number;
  presetDate?: string;
  onClose: () => void;
}) {
  const vehicles = data.vehicles ?? [];
  const [vehicleId, setVehicleId] = useState<string>(initial ? String(initial.vehicleId) : presetVehicleId ? String(presetVehicleId) : vehicles[0] ? String(vehicles[0].id) : "");
  const [title, setTitle] = useState(initial?.title ?? "");
  // Opened from a calendar day, the form starts on that day — a past day
  // clamps to today, matching how new events open from a past selected day.
  const [dueDate, setDueDate] = useState(
    initial?.dueDate ??
      (presetDate && presetDate >= todayKey() ? presetDate : todayKey()),
  );
  const [dueMileage, setDueMileage] = useState(initial?.dueMileage != null ? String(initial.dueMileage) : "");
  const [cost, setCost] = useState(initial?.costCents != null ? (initial.costCents / 100).toFixed(2) : "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState("");
  const addTask = useHubMutation((args: Parameters<typeof api.addAutoTask>[0]) => api.addAutoTask(args));
  const updateTask = useHubMutation((args: Parameters<typeof api.updateAutoTask>[0]) => api.updateAutoTask(args));
  const deleteTask = useHubMutation((args: { id: number }) => api.deleteAutoTask(args));
  const toggleTask = useHubMutation((args: { id: number; done: boolean; completedDate: string | null }) => api.toggleAutoTask(args));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!vehicleId) { setError("Pick a vehicle first. Add one from the Auto tab if you haven't yet."); return; }
    if (!title.trim()) { setError("Name the service first, e.g. Oil Change."); return; }
    if (!dueDate) { setError("Pick a due date."); return; }
    const dm = dueMileage.trim() ? Number(dueMileage.replace(/,/g, "")) : null;
    if (dm != null && (!Number.isFinite(dm) || dm < 0)) { setError("Enter a due mileage of 0 or more, or leave it blank."); return; }
    const dollars = cost.trim() ? Number.parseFloat(cost) : null;
    if (dollars != null && (!Number.isFinite(dollars) || dollars < 0)) { setError("Enter a cost of $0 or more, or leave it blank."); return; }
    setError("");
    const payload = { vehicleId: Number(vehicleId), title: title.trim(), dueDate, dueMileage: dm != null ? Math.round(dm) : null, costCents: dollars != null ? Math.round(dollars * 100) : null, notes: notes.trim() };
    if (initial) updateTask.mutate({ id: initial.id, ...payload }, { onSuccess: onClose });
    else addTask.mutate(payload, { onSuccess: onClose });
  };

  return (
    <SheetShell title={initial ? "Edit Service" : "Add Auto Service"} onClose={onClose}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div>
          <label htmlFor="auto-vehicle" className={labelCls}>Vehicle</label>
          <select id="auto-vehicle" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={inputCls}>
            <option value="">Select a vehicle…</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>)}
          </select>
          {vehicles.length === 0 ? <p className="mt-1 text-sm font-bold text-red-400">No vehicles yet. Close this and tap Add Vehicle on the Auto tab first.</p> : null}
        </div>
        <div>
          <label htmlFor="auto-title" className={labelCls}>Service</label>
          <input {...FIELDS.addAutoTask.title} id="auto-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Oil Change, Tire Rotation, Brakes…" className={inputCls} list="auto-suggestions" />
          <datalist id="auto-suggestions">{AUTO_SERVICE_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
          <div className="mt-2 flex flex-wrap gap-1.5">{AUTO_SERVICE_SUGGESTIONS.slice(0, 6).map((s) => <button key={s} type="button" onClick={() => setTitle(s)} className={`rounded-full px-2.5 py-1 text-xs font-black ${title === s ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-2)]"}`}>{s}</button>)}</div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label htmlFor="auto-due" className={labelCls}>Due date</label><input id="auto-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} /></div>
          <div><label htmlFor="auto-mileage" className={labelCls}>Due at mileage (optional)</label><input id="auto-mileage" inputMode="numeric" value={dueMileage} onChange={(e) => setDueMileage(e.target.value)} placeholder="90000" className={inputCls} /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label htmlFor="auto-cost" className={labelCls}>Cost / estimate ($) — optional</label><input id="auto-cost" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0.00" className={inputCls} /></div>
          <div><label htmlFor="auto-notes" className={labelCls}>Notes (optional)</label><input {...FIELDS.addAutoTask.notes} id="auto-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shop, parts, warranty…" className={inputCls} /></div>
        </div>
        {initial ? (
          <button type="button" onClick={() => toggleTask.mutate({ id: initial.id, done: !initial.done, completedDate: !initial.done ? todayKey() : null }, { onSuccess: onClose })} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black">{initial.done ? "Mark not done" : "Mark done today"}</button>
        ) : null}
        {error ? <p className="text-sm font-bold text-red-400">{error}</p> : null}
        <button type="submit" className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-white">{initial ? "Save Changes" : "Add Service"}</button>
        {initial ? <DeleteRow label="Delete service" onDelete={() => deleteTask.mutate({ id: initial.id }, { onSuccess: onClose })} /> : null}
      </form>
    </SheetShell>
  );
}

/* --------------------------------- App ---------------------------------- */

const TABS: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "lists", label: "Lists", icon: ShoppingCart },
  { id: "chores", label: "Chores", icon: ListChecks },
  { id: "meals", label: "Meals", icon: UtensilsCrossed },
  { id: "budget", label: "Budget", icon: Wallet },
  { id: "auto", label: "Auto", icon: Car },
  { id: "settings", label: "Settings", icon: Settings },
];

// The fixed bottom tab bar: Calendar, Lists, Chores, Budget, Settings.
// Meals and Auto stay reachable from the hamburger menu.
const PRIMARY_TABS: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "lists", label: "Lists", icon: ShoppingCart },
  { id: "chores", label: "Chores", icon: ListChecks },
  { id: "budget", label: "Budget", icon: Wallet },
  { id: "settings", label: "Settings", icon: Settings },
];

function VoiceSheet({ data, onClose }: { data: HubData; onClose: () => void }) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [draft, setDraft] = useState<VoiceDraft | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const addEvent = useHubMutation((args: Parameters<typeof api.addEvent>[0]) => api.addEvent(args), "Event saved");
  const addChore = useHubMutation((args: Parameters<typeof api.addChore>[0]) => api.addChore(args), "Chore saved");
  const addBill = useHubMutation((args: Parameters<typeof api.addBill>[0]) => api.addBill(args), "Bill saved");
  const addListItem = useHubMutation((args: { listId: number; text: string; categoryId: number | null }) => api.addListItem(args), "Added to list");

  const listen = async () => {
    setError("");
    setDraft(null);
    setHeard("");
    // Ask for microphone access up front so the permission prompt
    // shows on the first tap instead of failing silently.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      setError("Microphone access was blocked. Allow it in your browser settings, then tap the mic again.");
      return;
    }
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!Ctor) {
      setError("Voice isn't supported in this browser. Try Chrome on Android.");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    setListening(true);
    rec.onresult = (e: any) => {
      const text = e.results?.[0]?.[0]?.transcript ?? "";
      setHeard(text);
      const parsed = parseVoice(text);
      if (!parsed) setError("I couldn't make sense of that. Try again, like \"Dentist Friday at 2\".");
      else setDraft(parsed);
    };
    rec.onerror = (e: any) => {
      setListening(false);
      setError(e?.error === "not-allowed" ? "Microphone permission was blocked. Allow it in your browser settings and try again." : "I didn't catch that. Try again.");
    };
    rec.onend = () => setListening(false);
    try { rec.start(); } catch { setListening(false); }
  };

  const describe = (d: VoiceDraft): string => {
    if (d.kind === "event") return `Event: ${d.title} — ${d.date}${d.time ? ` at ${d.time}` : " (all day)"}`;
    if (d.kind === "chore") return `Chore: ${d.title} — due ${d.date}`;
    if (d.kind === "bill") return `Bill: ${d.name} — $${(d.amountCents / 100).toFixed(2)}, due day ${d.dueDay}, ${d.frequency === "once" ? "one-time" : `recurring ${d.frequency}`} (shared, split equally)`;
    return `List${d.listName ? ` (${d.listName})` : ""}: ${d.items.join(", ")}`;
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError("");
    try {
      if (draft.kind === "event") {
        await addEvent.mutateAsync({ title: draft.title, date: draft.date, time: draft.time, endTime: null, allDay: !draft.time, attendeeIds: [], notes: "", repeatPattern: "none", repeatUntil: null });
      } else if (draft.kind === "chore") {
        await addChore.mutateAsync({ title: draft.title, assigneeMemberId: null, dueDate: draft.date, priority: "normal", recurrence: "none", recurrenceDays: null, recurrenceIntervalDays: null });
      } else if (draft.kind === "bill") {
        if (draft.amountCents <= 0) { setError("I didn't hear an amount. Say it like \"Electric bill 96 dollars due on the 15th\"."); setSaving(false); return; }
        const equal = equalSplitPercents(data.members.length);
        await addBill.mutateAsync({ name: draft.name, amountCents: draft.amountCents, category: "Bills", memberId: null, shared: true, dueDay: draft.dueDay, reminderTime: "09:00", startMonth: monthOf(todayKey()), frequency: draft.frequency, frequencyDays: null, splits: data.members.map((m, i) => ({ memberId: m.id, percent: equal[i] ?? 0 })) });
      } else {
        const wanted = (draft.listName ?? "").toLowerCase();
        const list = data.lists.find((l) => l.name.toLowerCase() === wanted) ??
          data.lists.find((l) => wanted && l.name.toLowerCase().includes(wanted)) ??
          data.lists[0];
        if (!list) { setError("You don't have a list yet. Make one in the Lists tab first."); setSaving(false); return; }
        for (const item of draft.items) {
          await addListItem.mutateAsync({ listId: list.id, text: item, categoryId: null });
        }
      }
      onClose();
    } catch {
      setError("That didn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SheetShell title="Add by voice" onClose={onClose}>
      <div className="flex flex-col items-center gap-4 py-2">
        <button
          type="button"
          onClick={listen}
          disabled={listening}
          aria-label={listening ? "Listening" : "Tap and speak"}
          className={`grid h-20 w-20 place-items-center rounded-full text-white ${listening ? "animate-pulse bg-red-500" : "bg-[var(--accent)]"}`}
        >
          <Mic size={34} />
        </button>
        <p className="text-center font-bold text-[var(--dim)]">
          {listening ? "Listening…" : "Tap and say it"}
        </p>
        <p className="text-center text-sm font-semibold text-[var(--dim)]">
          "Dentist Friday at 2" · "Electric bill 96 dollars due on the 15th" · "Take out the trash tomorrow" · "Add milk and eggs to groceries"
        </p>
        {heard ? <p className="text-center font-black">"{heard}"</p> : null}
        {draft ? (
          <div className="w-full rounded-2xl bg-[var(--surface-2)] p-4">
            <p className="font-black">{describe(draft)}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => void save()} disabled={saving} className="flex-1 rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-60">
                {saving ? "Saving…" : "Add it"}
              </button>
              <button type="button" onClick={listen} disabled={listening || saving} className="flex-1 rounded-xl border border-[var(--border)] px-4 py-3 font-black disabled:opacity-60">
                Say it again
              </button>
            </div>
          </div>
        ) : null}
        {error ? <p className="text-center font-bold text-red-400" role="alert">{error}</p> : null}
      </div>
    </SheetShell>
  );
}

export function App() {
  const [tab, setTab] = useState<Tab>("calendar");
  // Theme: a per-device choice stored in localStorage ("system" is the
  // default — follow the phone's light/dark setting). The resolved theme
  // is applied to <html> (see theme.ts) so every screen, including the
  // sign-in gate, gets it from the first paint, and it updates live when
  // the device theme changes while the app is open.
  const [themePref, setThemePrefState] = useState<ThemePreference>(() => readThemePreference());
  const [systemDark, setSystemDark] = useState<boolean>(() => systemPrefersDark());
  const theme = resolveTheme(themePref, systemDark);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    else mq.addListener(onChange);
    return () => {
      if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onChange);
      else mq.removeListener(onChange);
    };
  }, []);
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  const [weekStart, setWeekStart] = useState(() => mondayOf(todayKey()));
  const [selectedDay, setSelectedDayState] = useState(todayKey());
  const [sheet, setSheet] = useState<Sheet>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Sign-in gate: accounts live on the server (registerAccount /
  // loginAccount / joinWithInvite), so multiple people can each log in
  // with their own email and password on any device. The session token
  // is cached on this device with the signed-in user so a reload stays
  // signed in. Each account belongs to one household, and getHub only
  // ever returns that household's hub — creating an account starts a
  // new household, joining with an invite code joins the inviter's.
  const [authUser, setAuthUser] = useState<AuthUser | null>(() => {
    try {
      const raw = localStorage.getItem("hearth-auth-user");
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AuthUser>;
      return parsed && typeof parsed.name === "string" && typeof parsed.email === "string"
        ? {
            id: typeof parsed.id === "number" ? parsed.id : undefined,
            name: parsed.name,
            email: parsed.email,
            role: parsed.role === "owner" || parsed.role === "member" ? parsed.role : undefined,
            isKid: parsed.isKid === true ? true : undefined,
            sessionToken: typeof parsed.sessionToken === "string" ? parsed.sessionToken : undefined,
          }
        : null;
    } catch {
      return null;
    }
  });
  // App store rating pop-up: logins are counted on this device (the same
  // place the sign-in itself is kept). After the 3rd login the pop-up asks
  // for a rating — once. "Maybe later" (or the X) closes it for that login
  // and it asks again on the next login; rating or "No thanks" marks it
  // done on this device and it never asks again.
  const [ratingPrompt, setRatingPrompt] = useState<"hidden" | "ask" | "thanks">("hidden");
  const [ratingStars, setRatingStars] = useState(0);
  const [ratingError, setRatingError] = useState("");
  // Rating state is per account, not per device: the login count and the
  // "already rated / declined" flag live under keys with the account id,
  // so a new person signing in on a shared device starts at login 1 and
  // only gets asked after their own 3rd login.
  const ratingKey = (u: AuthUser | null | undefined) =>
    u ? `hearth-rating-${u.id != null ? u.id : u.email}` : "hearth-rating";
  const signIn = (user: AuthUser) => {
    let loginCount = 1;
    let ratingDone = false;
    let welcomeSeen = false;
    try {
      localStorage.setItem("hearth-auth-user", JSON.stringify(user));
      const key = ratingKey(user);
      const prev = Number.parseInt(localStorage.getItem(`${key}-login-count`) ?? "0", 10);
      loginCount = (Number.isFinite(prev) ? prev : 0) + 1;
      localStorage.setItem(`${key}-login-count`, String(loginCount));
      ratingDone = localStorage.getItem(`${key}-done`) === "1";
      welcomeSeen = localStorage.getItem(`${welcomeKey(user)}-seen`) === "1";
    } catch {
      /* storage unavailable — the hub still opens for this session */
    }
    setAuthUser(user);
    // The welcome pop-up takes this login when it hasn't been seen yet —
    // the rating question waits for a later login so two pop-ups never
    // stack on top of each other.
    if (!welcomeSeen) {
      setRatingPrompt("hidden");
    } else if (loginCount >= 3 && !ratingDone) {
      setRatingStars(0);
      setRatingError("");
      setRatingPrompt("ask");
    } else {
      setRatingPrompt("hidden");
    }
  };
  const closeRatingLater = () => setRatingPrompt("hidden");
  const declineRating = () => {
    try {
      localStorage.setItem(`${ratingKey(authUser)}-done`, "1");
    } catch {
      /* storage unavailable */
    }
    setRatingPrompt("hidden");
  };
  const submitRating = () => {
    if (ratingStars < 1) {
      setRatingError("Tap a star to choose your rating first.");
      return;
    }
    setRatingError("");
    try {
      localStorage.setItem(`${ratingKey(authUser)}-done`, "1");
      localStorage.setItem(`${ratingKey(authUser)}-stars`, String(ratingStars));
    } catch {
      /* storage unavailable */
    }
    setRatingPrompt("thanks");
  };
  // First-login welcome pop-up: after a person's first sign-in, show a
  // short "Welcome to Helpful Hub" how-to once. Like the rating pop-up,
  // the "seen" flag is per account, so a new person signing in on a
  // shared device gets their own welcome.
  const [welcomePrompt, setWelcomePrompt] = useState(false);
  // Sign-out warning: both sign-out buttons (header + Settings) open this
  // confirm first. The actual signOut() still runs unwarned for automatic
  // sign-outs (expired session) and for leave-hub / delete-hub success.
  const welcomeKey = (u: AuthUser | null | undefined) =>
    u ? `hearth-welcome-${u.id != null ? u.id : u.email}` : "hearth-welcome";
  const [signOutConfirm, setSignOutConfirm] = useState(false);
  const dismissWelcome = () => {
    try {
      localStorage.setItem(`${welcomeKey(authUser)}-seen`, "1");
    } catch {
      /* storage unavailable */
    }
    setWelcomePrompt(false);
  };
  // Add to Home Screen (web app only — the hook reports installed when
  // the app runs standalone, so nothing here ever shows once installed).
  const install = useInstallPrompt();
  const [installPopup, setInstallPopup] = useState(false);
  // Once per session: the popup shows a moment after the Calendar opens, and
  // only when the browser can actually install (Android prompt ready, or
  // iOS with its manual steps). It waits out the welcome and rating
  // pop-ups so two never stack.
  const installPopupShownRef = useRef(false);
  useEffect(() => {
    if (tab !== "calendar") return;
    if (installPopupShownRef.current) return;
    if (install.installed || install.dismissed) return;
    if (welcomePrompt || ratingPrompt !== "hidden") return;
    if (!install.canPrompt && !install.isIOS) return;
    const t = window.setTimeout(() => {
      installPopupShownRef.current = true;
      setInstallPopup(true);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [tab, install.installed, install.dismissed, install.canPrompt, install.isIOS, welcomePrompt, ratingPrompt]);
  const dismissInstallPopup = () => {
    install.dismiss();
    setInstallPopup(false);
  };
  const signOut = () => {
    // Tell the server this session is done, so its token stops working.
    // The token is still in storage at this point, so the call carries it.
    void api.logoutAccount({}).catch(() => {
      /* already signed out server-side, or offline — local sign-out still stands */
    });
    try {
      localStorage.removeItem("hearth-auth-user");
    } catch {
      /* storage unavailable */
    }
    setAuthUser(null);
    setTab("calendar");
    setSheet(null);
    setQuickOpen(false);
    setMenuOpen(false);
    setRatingPrompt("hidden");
    setWelcomePrompt(false);
  };

  const hub = useQuery({
    queryKey: ["hub"],
    queryFn: () => api.getHub({}),
    enabled: !!authUser,
  });
  const data: HubData | undefined = hub.data as ApiResponse<typeof api, "getHub"> | undefined;
  const hubBackground = (data?.backgroundColor ?? null) as BackgroundId | null;
  useEffect(() => {
    if (hubBackground && BACKGROUND_OPTIONS.some((o) => o.id === hubBackground)) {
      applyBackground(hubBackground);
      saveBackground(hubBackground);
    }
  }, [hubBackground]);
  const qc = useQueryClient();
  // The caller's role, fresh from the server's account list (falling back
  // to the role saved at sign-in). Only owners can hide the Support Us bar.
  const myAccount = (data?.accounts ?? []).find((a) => a.email.toLowerCase() === (authUser?.email ?? "").toLowerCase());
  const isOwner = myAccount?.role === "owner" || authUser?.role === "owner";
  // Kid Safe View: a login flagged Kid by an owner sees only their own
  // day and their own chores. The flag comes fresh from getHub (which
  // also strips the kid's view of the household's data), falling back
  // to what was saved at sign-in. kidMemberId is the family member the
  // kid is linked to — null when a parent hasn't linked them yet.
  const isKid = myAccount?.isKid === true || authUser?.isKid === true;
  const kidMemberId = myAccount?.memberId ?? null;
  // Kid Safe View: kids only ever see Calendar, Chores, and Meals.
  // Lists, Budget, Family, Auto, and Settings are hidden from the menu
  // and the bottom tab bar (the redirect below sends a kid back to the
  // Calendar if they land on one anyway).
  const hiddenMenuTabs = useMemo(() => {
    const hidden = new Set<string>();
    if (isKid) {
      for (const t of ["lists", "budget", "auto", "settings"]) hidden.add(t);
    }
    return hidden;
  }, [isKid]);
  // If the tab being viewed gets hidden, go back to the Calendar
  // instead of showing a tab with no menu entry.
  useEffect(() => {
    if (hiddenMenuTabs.has(tab)) setTab("calendar");
  }, [hiddenMenuTabs, tab]);
  // A 401 means the session is gone (signed out elsewhere, expired, or
  // from before sessions existed) — drop back to the sign-in gate
  // instead of showing a dead hub.
  useEffect(() => {
    if (hub.isError && hub.error instanceof Error && /sign in again/i.test(hub.error.message)) {
      signOut();
    }
  }, [hub.isError, hub.error]);
  // Google Calendar connect, landing: the server redirects back here
  // with ?gcal=connected (or =error). Show a one-time note, refresh
  // the hub so the imported events appear, and clean the URL.
  const [gcalNotice, setGcalNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  useEffect(() => {
    let gcal: string | null = null;
    try {
      gcal = new URLSearchParams(window.location.search).get("gcal");
    } catch {
      gcal = null;
    }
    if (!gcal) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("gcal");
      window.history.replaceState(null, "", url.toString());
    } catch {
      /* the notice still shows — the URL just keeps the param */
    }
    if (gcal === "connected") {
      setGcalNotice({ kind: "ok", text: "Google Calendar connected. Your phone events now show on the hub calendar for everyone in the hub." });
      void qc.invalidateQueries({ queryKey: ["hub"] });
    } else {
      setGcalNotice({ kind: "error", text: "Google Calendar couldn't connect. Try again from Settings." });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Google Calendar auto-refresh: when the hub loads and the account's
  // last import is over 5 minutes old, pull fresh events in. Once per
  // mount — the server throttles too, and the refresh lands through the
  // hub invalidation.
  const gcalAutoSynced = useRef(false);
  useEffect(() => {
    if (!data?.googleCalendar?.connected || gcalAutoSynced.current) return;
    const last = data.googleCalendar.lastSyncedAt;
    if (last != null && Date.now() - last < 5 * 60 * 1000) return;
    gcalAutoSynced.current = true;
    void api
      .syncGoogleCalendar({})
      .then(() => qc.invalidateQueries({ queryKey: ["hub"] }))
      .catch(() => {
        /* a failed auto-refresh is not fatal — Settings shows the error and Refresh retries it */
      });
  }, [data?.googleCalendar?.connected, data?.googleCalendar?.lastSyncedAt]);
  // Show the first-login welcome once per account — after sign-in, and on
  // reload for an account that signed in before this pop-up existed.
  useEffect(() => {
    if (!authUser) return;
    try {
      if (localStorage.getItem(`${welcomeKey(authUser)}-seen`) !== "1") setWelcomePrompt(true);
    } catch {
      /* storage unavailable — the welcome just won't show */
    }
  }, [authUser]);
  const qcTop = useQueryClient();
  const hideSupportBar = useMutation({
    mutationFn: async () => await api.setTipJarHidden({ hidden: true }),
    onMutate: async () => {
      await qcTop.cancelQueries({ queryKey: ["hub"] });
      qcTop.setQueryData<HubData>(["hub"], (old) => (old ? { ...old, tipJarHidden: true } : old));
    },
    onSuccess: () => void qcTop.invalidateQueries({ queryKey: ["hub"] }),
    onError: () => void qcTop.invalidateQueries({ queryKey: ["hub"] }),
  });

  // Active (fired, not dismissed) reminders drive browser notifications —
  // once per reminder firing, tracked in localStorage so it doesn't repeat
  // on refetch. There is no bell or enable switch: notifications are on
  // automatically, so the app asks the browser for permission on its own
  // as soon as the hub loads after sign-in. The browser shows its own
  // one-time allow prompt; once allowed, due reminders pop up while the
  // hub is open.
  const activeReminders = useMemo(() => {
    if (!data) return [];
    const now = new Date();
    return reminderOccurrences(data, now).filter(
      (o) => o.active && (o.itemType === "bill" || o.dueAt.getTime() >= now.getTime() - 48 * 60 * 60 * 1000),
    );
  }, [data]);
  // Past due = unpaid bills, unfinished chores, and open auto service past
  // their due date. These
  // notify on their own — no reminder needs to be set on the item first.
  const pastDueList = useMemo(() => (data ? pastDueItems(data) : []), [data]);
  // Signature of everything currently notifying (past due + due reminders).
  // The in-app notification banner can be dismissed for this exact set
  // today; a new past-due item or a newly fired reminder brings it back.
  const notifSignature = useMemo(() => {
    const parts = [
      ...pastDueList.map((i) => i.key),
      ...activeReminders.map((o) => `reminder-${o.reminder.id}-${o.occurrenceKey}`),
    ];
    return parts.join(",");
  }, [pastDueList, activeReminders]);
  const [notifBannerDismissed, setNotifBannerDismissed] = useState<string>(() => {
    try {
      return localStorage.getItem("hearth-notif-banner-dismissed") ?? "";
    } catch {
      return "";
    }
  });
  const notifBannerKey = `${todayKey()}:${notifSignature}`;
  const showNotifBanner =
    notifSignature.length > 0 && notifBannerDismissed !== notifBannerKey;
  const dismissNotifBanner = () => {
    setNotifBannerDismissed(notifBannerKey);
    try {
      localStorage.setItem("hearth-notif-banner-dismissed", notifBannerKey);
    } catch {
      /* storage unavailable */
    }
  };
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );
  useEffect(() => {
    if (!authUser || typeof Notification === "undefined") return;
    if (Notification.permission !== "default") {
      setNotifPermission(Notification.permission);
      return;
    }
    let cancelled = false;
    Notification.requestPermission()
      .then((p) => {
        if (!cancelled) setNotifPermission(p);
      })
      .catch(() => {
        /* permission prompt unavailable in this webview */
      });
    return () => {
      cancelled = true;
    };
  }, [authUser]);
  // Push: once notification permission is granted, subscribe this device
  // for push too — same prompt, no second ask — so reminders arrive even
  // when the hub is closed. Settings can turn it off per device, and
  // that choice sticks (see pushOptedOut). Browsers without push just
  // skip this silently and keep the in-app alerts.
  useEffect(() => {
    if (!authUser || notifPermission !== "granted") return;
    if (!pushSupported() || pushOptedOut()) return;
    void enablePush().catch(() => {
      /* push unavailable on this browser — in-app alerts still work */
    });
  }, [authUser, notifPermission]);
  useEffect(() => {
    if (notifPermission !== "granted") return;
    for (const o of activeReminders) {
      const key = `hearth-notified-${o.reminder.id}-${o.occurrenceKey}`;
      try {
        if (localStorage.getItem(key)) continue;
        localStorage.setItem(key, "1");
      } catch {
        continue;
      }
      try {
        new Notification(`Reminder: ${o.title}`, {
          body: `${o.kindLabel} due ${formatDateTime(o.dueAt)} — ${reminderOffsetLabel(o.reminder.offsetMinutes)}`,
        });
      } catch {
        /* notifications unavailable in this webview */
      }
    }
  }, [activeReminders, notifPermission]);
  // Past-due browser notifications: once per past-due item per day while
  // it stays past due (tracked in localStorage, keyed by today's date, so
  // it re-notifies tomorrow if the item still isn't cleared, but doesn't
  // repeat on every reload the same day). With more than 3 past due, one
  // summary notification fires instead of a pop-up per item.
  useEffect(() => {
    if (notifPermission !== "granted") return;
    if (pastDueList.length === 0) return;
    const today = todayKey();
    if (pastDueList.length > 3) {
      const key = `hearth-pastdue-notified-summary-${today}-${pastDueList.map((i) => i.key).join(",")}`;
      try {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key, "1");
      } catch {
        return;
      }
      try {
        new Notification(`Past due: ${pastDueList.length} items`, {
          body: `${pastDueList
            .slice(0, 3)
            .map((i) => `${i.title} (${i.daysOverdue}d overdue)`)
            .join(", ")} +${pastDueList.length - 3} more — open Helpful Hub to see them all.`,
        });
      } catch {
        /* notifications unavailable in this webview */
      }
      return;
    }
    for (const item of pastDueList) {
      const key = `hearth-pastdue-notified-${item.key}-${today}`;
      try {
        if (localStorage.getItem(key)) continue;
        localStorage.setItem(key, "1");
      } catch {
        continue;
      }
      try {
        new Notification(`Past due: ${item.title}`, {
          body: `${item.kindLabel} was due ${formatDayShort(item.dueKey)} · ${item.daysOverdue} day${item.daysOverdue === 1 ? "" : "s"} overdue`,
        });
      } catch {
        /* notifications unavailable in this webview */
      }
    }
  }, [pastDueList, notifPermission]);

  const selectDay = (d: string) => {
    setSelectedDayState(d);
    setWeekStart(mondayOf(d));
  };
  const shiftWeek = (dir: number) => {
    const next = addDays(weekStart, dir * 7);
    setWeekStart(next);
    setSelectedDayState((prev) => addDays(prev, dir * 7));
  };
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // The rating and welcome pop-ups are inline JSX, not SheetShells, so they
  // hold the same scroll lock directly — one count per open pop-up, so the
  // page stays locked until the last one closes.
  useEffect(() => {
    const openCount =
      (ratingPrompt !== "hidden" ? 1 : 0) + (welcomePrompt ? 1 : 0) + (installPopup ? 1 : 0);
    for (let i = 0; i < openCount; i++) lockBackgroundScroll();
    return () => {
      for (let i = 0; i < openCount; i++) unlockBackgroundScroll();
    };
  }, [ratingPrompt, welcomePrompt, installPopup]);

  const setThemePref = (pref: ThemePreference) => {
    setThemePrefState(pref);
    saveThemePreference(pref);
  };

  // The quick toggle (top bar, sign-in screen) flips the theme you're
  // actually seeing right now and saves it as an explicit choice.
  const toggleTheme = () => {
    setThemePref(theme === "dark" ? "light" : "dark");
  };

  const quickAdd = (kind: "event" | "chore" | "meal" | "list" | "expense" | "bill" | "member" | "vehicle" | "autoTask") => {
    setQuickOpen(false);
    setMenuOpen(false);
    if (kind === "event") setSheet({ kind: "event", date: selectedDay });
    else if (kind === "chore") setSheet({ kind: "chore", date: selectedDay });
    else if (kind === "meal") setSheet({ kind: "meal", date: selectedDay, slot: "dinner" });
    else if (kind === "list") setTab("lists");
    else if (kind === "expense") {
      setTab("budget");
      setSheet({ kind: "expense" });
    }
    else if (kind === "bill") {
      setTab("budget");
      setSheet({ kind: "bill" });
    }
    else if (kind === "vehicle") {
      setTab("auto");
      setSheet({ kind: "vehicle" });
    }
    else if (kind === "autoTask") {
      setTab("auto");
      setSheet({ kind: "autoTask", date: selectedDay });
    }
    else setTab("settings");
  };

  if (!authUser) {
    return (
      <div
        className="min-h-screen bg-[var(--bg)] text-[var(--text)]"
      >
        <SignInGate onSignIn={signIn} theme={theme} onToggleTheme={toggleTheme} />
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-[var(--bg)] text-[var(--text)]"
    >
      <ToastHost />
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)] pt-safe">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="hub-menu"
            aria-haspopup="true"
            onClick={() => {
              setMenuOpen((o) => !o);
              setQuickOpen(false);
            }}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-2)]"
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
          <button
            type="button"
            aria-label="Go to Calendar"
            aria-current={tab === "calendar" ? "page" : undefined}
            title="Go to Calendar"
            onClick={() => {
              setTab("calendar");
              setMenuOpen(false);
              setQuickOpen(false);
              setSheet(null);
              try {
                window.scrollTo({ top: 0, behavior: "smooth" });
              } catch {
                /* scroll unavailable in this webview */
              }
            }}
            className="shrink-0 cursor-pointer"
          >
            <img src="/logo-mark.png" alt="" className="h-10 w-10 rounded-xl object-cover" />
          </button>
          <button
            type="button"
            aria-label="Go to Calendar"
            onClick={() => {
              setTab("calendar");
              setMenuOpen(false);
              setQuickOpen(false);
              setSheet(null);
              try {
                window.scrollTo({ top: 0, behavior: "smooth" });
              } catch {
                /* scroll unavailable in this webview */
              }
            }}
            className="hidden min-w-0 cursor-pointer truncate text-left text-lg font-black min-[480px]:inline"
          >
            Helpful Hub
          </button>
          <div className="relative ml-auto flex shrink-0 gap-2">
            {/* Kid Safe View: kids can't add anything, so no quick-add. */}
            {!isKid ? (
              <>
              <button
                type="button"
                aria-label="Quick add"
                aria-expanded={quickOpen}
                onClick={() => {
                  setQuickOpen((o) => !o);
                  setMenuOpen(false);
                }}
                className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--accent)] text-white"
              >
                <Plus size={22} strokeWidth={3} />
              </button>
              {voiceSupported() && !isKid ? (
                <button
                  type="button"
                  aria-label="Add by voice"
                  onClick={() => { setSheet({ kind: "voice" }); setQuickOpen(false); setMenuOpen(false); }}
                  className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface-2)]"
                >
                  <Mic size={20} />
                </button>
              ) : null}
              </>
            ) : null}
            <button
              type="button"
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={toggleTheme}
              className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface-2)]"
            >
              {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <span
              className="hidden h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--surface-3)] text-sm font-black sm:grid"
              title={`${authUser.name} · ${authUser.email}`}
              aria-label={`Signed in as ${authUser.name}`}
            >
              {authUser.name.trim().charAt(0).toUpperCase() || "?"}
            </span>
            <button
              type="button"
              aria-label="Sign out"
              onClick={() => setSignOutConfirm(true)}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-[var(--surface-2)] px-3 font-black"
            >
              <LogOut size={18} />
              <span className="hidden sm:inline">Sign out</span>
            </button>
            {quickOpen ? (
              <>
                <button
                  type="button"
                  aria-label="Close quick add menu"
                  onClick={() => setQuickOpen(false)}
                  className="fixed inset-0 top-[121px] z-30 cursor-default"
                />
                <div className="absolute top-12 right-0 z-40 w-52 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-xl">
                {(
                  [
                    ["event", "Add event", CalendarDays],
                    ["chore", "Add chore", ListChecks],
                    ["meal", "Plan tonight's dinner", UtensilsCrossed],
                    ["list", "New list or item", ShoppingCart],
                    ["expense", "Add expense", Wallet],
                    ["bill", "Add recurring bill", Receipt],
                    ["member", "Add family member", Users],
                    ["vehicle", "Add vehicle", Car],
                    ["autoTask", "Add auto service", Wrench],
                  ] as const
                ).map(([kind, label, Icon]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => quickAdd(kind)}
                    className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left font-bold hover:bg-[var(--surface-2)]"
                  >
                    <Icon size={17} className="text-[var(--accent)]" /> {label}
                  </button>
                ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
        {!data?.tipJarHidden ? (
          <div className="mx-auto max-w-3xl px-4 pb-3" aria-label="Support Us">
            <div className="relative">
              {data?.tipJarUrl ? (
                <a href={data.tipJarUrl} target="_blank" rel="noreferrer" aria-label="Support Us — leave a tip" className="flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2 pr-12 text-sm font-black text-white">
                  <Heart size={16} /> Support Us
                </a>
              ) : (
                <button type="button" aria-label="Support Us — set up in Settings" onClick={() => { setTab("settings"); setMenuOpen(false); setQuickOpen(false); try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* scroll unavailable */ } }} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2 pr-12 text-sm font-black text-white">
                  <Heart size={16} /> Support Us
                </button>
              )}
              {isOwner ? (
                <button
                  type="button"
                  aria-label="Remove Support Us from the top"
                  title="Remove from the top"
                  disabled={hideSupportBar.isPending}
                  onClick={() => hideSupportBar.mutate()}
                  className="absolute top-1/2 right-1.5 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg bg-white/20 text-white hover:bg-white/30 disabled:opacity-50"
                >
                  <X size={18} strokeWidth={3} />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        {menuOpen ? (
          <>
            <button
              type="button"
              aria-label="Close menu"
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 top-[121px] z-20 cursor-default bg-black/30"
            />
            <div className="relative z-30 mx-auto max-w-3xl px-4 pb-3">
              <nav
                id="hub-menu"
                aria-label="Hub sections"
                className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-xl"
              >
                <p className="px-3 pt-2 pb-1 text-xs font-black tracking-wide text-[var(--dim)] uppercase">
                  Go to
                </p>
                {TABS.filter(({ id }) => !hiddenMenuTabs.has(id)).map(({ id, label, icon: Icon }) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setTab(id);
                        setMenuOpen(false);
                      }}
                      aria-current={active ? "page" : undefined}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-bold ${
                        active
                          ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                          : "text-[var(--text)] hover:bg-[var(--surface-2)]"
                      }`}
                    >
                      <Icon size={20} className="shrink-0" />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {active ? <Check size={18} strokeWidth={3} className="shrink-0" /> : null}
                    </button>
                  );
                })}
                <p className="px-3 pt-2 pb-1 text-sm font-semibold text-[var(--dim)]">
                  Signed in as {authUser.name}
                </p>
              </nav>
            </div>
          </>
        ) : null}
      </header>

      <main className="mx-auto max-w-3xl px-4 pt-5 tab-bar-clearance">
        {hub.isPending ? (
          <div className="flex flex-col items-center gap-4 py-20 text-center" role="status" aria-label="Loading your hub">
            <img src="/logo-mark.png" alt="" className="hh-logo-pulse h-20 w-20 rounded-3xl object-cover" />
            <p className="font-bold text-[var(--dim)]">Loading your hub…</p>
          </div>
        ) : hub.isError || !data ? (
          <div className="py-16 text-center">
            <p className="font-bold text-[var(--dim)]">
              The hub couldn&apos;t load. Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={() => hub.refetch()}
              className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2 font-black text-white"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {gcalNotice ? (
              <section
                aria-label="Google Calendar"
                className={`mb-4 flex items-start justify-between gap-2 rounded-3xl border bg-[var(--surface)] p-4 ${gcalNotice.kind === "error" ? "border-red-500/50" : "border-teal-500/50"}`}
              >
                <p className="font-bold">{gcalNotice.text}</p>
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setGcalNotice(null)}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--surface-2)]"
                >
                  <X size={16} />
                </button>
              </section>
            ) : null}
            {showNotifBanner ? (
              <section
                aria-label="Notifications"
                className={`mb-4 rounded-3xl border bg-[var(--surface)] p-4 ${pastDueList.length > 0 ? "border-red-500/50" : "border-amber-400/50"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-base font-black">
                    <Bell size={18} className={pastDueList.length > 0 ? "text-red-400" : "text-amber-400"} aria-hidden="true" />
                    Notifications
                    {pastDueList.length > 0 ? (
                      <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-black text-white">
                        {pastDueList.length} past due
                      </span>
                    ) : null}
                    {activeReminders.length > 0 ? (
                      <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-black text-white">
                        {activeReminders.length} reminder{activeReminders.length === 1 ? "" : "s"} due
                      </span>
                    ) : null}
                  </h2>
                  <button
                    type="button"
                    aria-label="Dismiss notifications for today"
                    onClick={dismissNotifBanner}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)]"
                  >
                    <X size={16} />
                  </button>
                </div>
                {pastDueList.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTab("calendar");
                      setMenuOpen(false);
                      try {
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      } catch {
                        /* scroll unavailable in this webview */
                      }
                    }}
                    className="mt-2 flex w-full items-start gap-2 rounded-2xl border border-red-500/60 bg-red-500/10 px-3 py-2.5 text-left"
                    aria-label={`View ${pastDueList.length} past due items on the Calendar`}
                  >
                    <AlertCircle size={17} className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block font-black text-red-400">Past due</span>
                      <span className="block text-sm font-semibold">
                        {pastDueList
                          .slice(0, 3)
                          .map((i) => `${i.title} · ${i.daysOverdue}d overdue`)
                          .join(" · ")}
                        {pastDueList.length > 3 ? ` · +${pastDueList.length - 3} more` : ""}
                      </span>
                      <span className="block text-sm font-semibold text-[var(--dim)]">Tap to see them on the Calendar.</span>
                    </span>
                  </button>
                ) : null}
                {activeReminders.length > 0 ? (
                  <ul className="mt-2 flex flex-col gap-2">
                    {activeReminders.slice(0, 3).map((o) => (
                      <li
                        key={`notif-reminder-${o.reminder.id}-${o.occurrenceKey}`}
                        className="flex items-start gap-2 rounded-2xl border border-amber-400/50 bg-amber-400/10 px-3 py-2.5"
                      >
                        <Bell size={17} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block font-black">Reminder: {o.title}</span>
                          <span className="block text-sm font-semibold text-[var(--dim)]">
                            {o.kindLabel} due {formatDateTime(o.dueAt)} — {reminderOffsetLabel(o.reminder.offsetMinutes)}
                          </span>
                        </span>
                      </li>
                    ))}
                    {activeReminders.length > 3 ? (
                      <li className="px-1 text-sm font-semibold text-[var(--dim)]">
                        +{activeReminders.length - 3} more reminder{activeReminders.length - 3 === 1 ? "" : "s"} due now
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </section>
            ) : null}
            <div key={tab} className="hh-fade">
            {tab === "calendar" && (
              <CalendarTab data={data} selectedDay={selectedDay} onSelectDay={selectDay} setSheet={setSheet} isKid={isKid} quickOpen={quickOpen} onQuickAdd={() => { setQuickOpen((o) => !o); setMenuOpen(false); }} />
            )}
            {tab === "lists" && <ListsTab data={data} />}
            {tab === "chores" && <ChoresTab data={data} setSheet={setSheet} isKid={isKid} kidMemberId={kidMemberId} />}
            {tab === "meals" && (
              <MealsTab data={data} weekStart={weekStart} onShiftWeek={shiftWeek} setSheet={setSheet} isKid={isKid} />
            )}
            {tab === "budget" && <BudgetTab data={data} setSheet={setSheet} />}
            {tab === "auto" && <AutoTab data={data} setSheet={setSheet} />}
            {tab === "settings" && (
              <SettingsTab data={data} setSheet={setSheet} theme={theme} themePref={themePref} onThemePref={setThemePref} authUser={authUser} onSignOut={signOut} onRequestSignOut={() => setSignOutConfirm(true)} goTab={setTab} install={install} />
            )}
            </div>
          </>
        )}
      </main>

      {/* Native-feeling bottom tab bar for the primary sections. Fixed to
          the bottom with pb-safe so it clears the iPhone home indicator.
          Same tab switching as the hamburger menu (setTab, close menu and
          quick-add, close any open sheet, scroll to top). */}
      <nav
        aria-label="Primary sections"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
      >
        <div className="mx-auto flex max-w-3xl items-stretch px-2 pt-2">
          {PRIMARY_TABS.filter(({ id }) => !hiddenMenuTabs.has(id)).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setMenuOpen(false);
                  setQuickOpen(false);
                  setSheet(null);
                  try {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  } catch {
                    /* scroll unavailable in this webview */
                  }
                }}
                aria-current={active ? "page" : undefined}
                aria-label={label}
                className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] leading-4 font-black ${
                  active ? "text-[var(--accent)]" : "text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                <Icon size={22} strokeWidth={active ? 2.5 : 2} />
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {sheet && data ? (
        sheet.kind === "event" ? (
          <EventSheet
            data={data}
            initial={sheet.event}
            presetDate={sheet.date}
            presetTime={sheet.time}
            onClose={() => setSheet(null)}
          />
        ) : sheet.kind === "chore" ? (
          <ChoreSheet data={data} initial={sheet.chore} presetDate={sheet.date} onClose={() => setSheet(null)} />
        ) : sheet.kind === "meal" ? (
          <MealSheet data={data} date={sheet.date} slot={sheet.slot} onClose={() => setSheet(null)} />
        ) : sheet.kind === "member" && sheet.member ? (
          <MemberSheet initial={sheet.member} members={data.members} onClose={() => setSheet(null)} />
        ) : sheet.kind === "bill" ? (
          <BillSheet data={data} initial={sheet.bill} onClose={() => setSheet(null)} />
        ) : sheet.kind === "expense" ? (
          <ExpenseSheet data={data} initial={sheet.expense} onClose={() => setSheet(null)} />
        ) : sheet.kind === "caps" ? (
          <CapsSheet data={data} onClose={() => setSheet(null)} />
        ) : sheet.kind === "vehicle" ? (
          <VehicleSheet initial={sheet.vehicle} onClose={() => setSheet(null)} />
        ) : sheet.kind === "autoTask" ? (
          <AutoTaskSheet data={data} initial={sheet.task} presetVehicleId={sheet.vehicleId} presetDate={sheet.date} onClose={() => setSheet(null)} />
        ) : sheet.kind === "voice" ? (
          <VoiceSheet data={data} onClose={() => setSheet(null)} />
        ) : null
      ) : sheet && sheet.kind === "vehicle" ? (
        <VehicleSheet initial={sheet.vehicle} onClose={() => setSheet(null)} />
      ) : null}

      {ratingPrompt !== "hidden" ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="rating-popup-title">
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xl">
            {ratingPrompt === "thanks" ? (
              <>
                <div className="flex justify-center gap-1" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star key={n} size={26} className={n <= ratingStars ? "fill-amber-400 text-amber-400" : "text-[var(--dim)]"} />
                  ))}
                </div>
                <h2 id="rating-popup-title" className="mt-3 text-center text-xl font-black">Thanks for rating us!</h2>
                <p className="mt-1 text-center font-semibold text-[var(--dim)]">
                  You gave Helpful Hub {ratingStars} star{ratingStars === 1 ? "" : "s"}. Thank you! Leaving the same rating on the app store really helps other families find us.
                </p>
                <button type="button" onClick={() => setRatingPrompt("hidden")} className="mt-4 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white">
                  Done
                </button>
              </>
            ) : (
              <>
                <div className="flex items-start justify-between gap-2">
                  <h2 id="rating-popup-title" className="text-xl font-black">Enjoying Helpful Hub?</h2>
                  <button type="button" aria-label="Close rating pop-up" onClick={closeRatingLater} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--surface-2)]">
                    <X size={18} />
                  </button>
                </div>
                <p className="mt-1 font-semibold text-[var(--dim)]">
                  Would you rate us on the app store? A quick rating helps other families find Helpful Hub and helps keep it free.
                </p>
                <div className="mt-4 flex justify-center gap-1.5" role="radiogroup" aria-label="Choose your star rating">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={ratingStars === n}
                      aria-label={`${n} star${n === 1 ? "" : "s"}`}
                      onClick={() => { setRatingStars(n); setRatingError(""); }}
                      className="grid h-11 w-11 place-items-center rounded-xl hover:bg-[var(--surface-2)]"
                    >
                      <Star size={30} className={n <= ratingStars ? "fill-amber-400 text-amber-400" : "text-[var(--dim)]"} />
                    </button>
                  ))}
                </div>
                {ratingError ? <p className="mt-1 text-center text-sm font-bold text-red-400">{ratingError}</p> : null}
                <button type="button" onClick={submitRating} className="mt-4 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white">
                  Rate on the app store
                </button>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={closeRatingLater} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black">
                    Maybe later
                  </button>
                  <button type="button" onClick={declineRating} className="rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black text-[var(--dim)]">
                    No thanks
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {welcomePrompt ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="welcome-popup-title">
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xl">
            <img src="/logo-mark.png" alt="" className="h-14 w-14 rounded-2xl object-cover" />
            <h2 id="welcome-popup-title" className="mt-3 text-xl font-black">Welcome to Helpful Hub</h2>
            <p className="mt-1 font-black text-[var(--accent)]">Your life in one place</p>
            <ul className="mt-4 flex flex-col gap-3 font-semibold">
              <li className="flex items-start gap-2.5">
                <Users size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span>Everyone you invite sees the same calendar, bills, lists, and chores.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Plus size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span>Tap + to add anything. Bills, chores, and meals show up on the Calendar.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <UserPlus size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span>Invite your household in Settings → People &amp; Invites. Kids get their own view: Calendar, Chores, and Meals.</span>
              </li>
            </ul>
            <button type="button" onClick={dismissWelcome} className="mt-5 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white">
              Get started
            </button>
          </div>
        </div>
      ) : null}

      {installPopup && !install.installed ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="install-popup-title">
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xl">
            <h2 id="install-popup-title" className="text-xl font-black">Add Helpful Hub to your home screen</h2>
            <p className="mt-2 font-semibold text-[var(--dim)]">
              Open it like an app, straight from your home screen.
            </p>
            {install.isIOS ? (
              <p className="mt-3 flex items-start gap-2 font-semibold">
                <Share2 size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <span>Tap Share, then Add to Home Screen.</span>
              </p>
            ) : null}
            <button
              type="button"
              onClick={async () => {
                if (install.isIOS) {
                  dismissInstallPopup();
                  return;
                }
                // The hook remembers the choice either way, so the
                // popup never comes back after this.
                await install.promptInstall();
                setInstallPopup(false);
              }}
              className="mt-4 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white"
            >
              {install.isIOS ? "Got it" : "Add to Home Screen"}
            </button>
            <button type="button" onClick={dismissInstallPopup} className="mt-2 w-full rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black text-[var(--dim)]">
              Not now
            </button>
          </div>
        </div>
      ) : null}

      {signOutConfirm ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="signout-popup-title">
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xl">
            <h2 id="signout-popup-title" className="text-xl font-black">Sign out?</h2>
            <p className="mt-1 font-semibold text-[var(--dim)]">
              Are you sure you want to log out? You&apos;ll need your email and password, or fingerprint, to sign back in. Your hub data stays saved.
            </p>
            <button type="button" onClick={() => { setSignOutConfirm(false); signOut(); }} className="mt-4 w-full rounded-xl bg-red-600 px-4 py-3 font-black text-white">
              Log out
            </button>
            <button type="button" onClick={() => setSignOutConfirm(false)} className="mt-2 w-full rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-black">
              Stay signed in
            </button>
          </div>
        </div>
      ) : null}

    </div>
  );
}
