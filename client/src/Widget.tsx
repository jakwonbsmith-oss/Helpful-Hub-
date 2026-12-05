import { useQuery } from "@tanstack/react-query";
import { CalendarDays, CloudSun, Home, ListChecks, Receipt, UtensilsCrossed } from "lucide-react";
import { api } from "./api";
import {
MEAL_SLOTS,
displayEventsOnDay,
formatDayShort,
formatTime,
holidayKindLabel,
holidaysOnDay,
money,
reminderOccurrences,
todayKey,
unpaidDueOccurrences,
} from "./hub";
import { widgetId, widgetSize } from "./spaceTarget";

export function Widget() {
  const hub = useQuery({ queryKey: ["hub"], queryFn: () => api.getHub({}) });
  const weatherLoc = hub.data?.weatherLocation ?? null;
  const weather = useQuery({
    queryKey: ["weather", weatherLoc],
    queryFn: () => api.getWeather({}),
    enabled: !!weatherLoc,
    staleTime: 15 * 60 * 1000,
    retry: 0,
  });
  const activeReminderCount = hub.data
    ? reminderOccurrences(hub.data).filter((o) => o.active).length
    : 0;
  const reminderLine =
    activeReminderCount > 0 ? (
      <p className="flex items-center gap-1.5 text-xs font-bold text-red-400">
        <span className="min-w-0 truncate">
          {activeReminderCount} reminder{activeReminderCount === 1 ? "" : "s"} due now
        </span>
      </p>
    ) : null;
  const weatherLine =
    weather.data && !weather.data.error && weather.data.temperature != null ? (
      <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--dim)]">
        <CloudSun size={13} className="shrink-0 text-[var(--accent)]" />
        <span className="min-w-0 truncate">
          {Math.round(weather.data.temperature)}
          {weather.data.unit.includes("°") ? weather.data.unit : `°${weather.data.unit}`}
          {weather.data.description ? ` · ${weather.data.description}` : ""}
          {weather.data.location && !/^-?\d/.test(weather.data.location) && (widgetSize === "medium" || widgetSize === "large") ? ` · ${weather.data.location}` : ""}
        </span>
      </p>
    ) : null;
  const size = widgetSize ?? "small";
  const today = todayKey();
  const data = hub.data;

  // Hub events for today — recurring rules expand into today's
  // occurrence, like everywhere else (see displayEventsOnDay).
  const dayEvents = data
    ? displayEventsOnDay(data, today)
        .filter((d) => d.source === "hub")
        .map((d) => d.event)
        .sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""))
    : [];
  // Holidays and daylight-saving changes are computed, not stored —
  // they show as read-only all-day rows, never as events.
  const todayHolidays = holidaysOnDay(today);
  const holidaySectionLabel =
    todayHolidays.length > 1
      ? "Holidays"
      : todayHolidays[0]?.kind === "dst"
        ? "Daylight Saving"
        : "Holiday";
  const nowTime = new Date();
  const nowStr = `${String(nowTime.getHours()).padStart(2, "0")}:${String(nowTime.getMinutes()).padStart(2, "0")}`;
  const nextEvent =
    dayEvents.find((e) => e.time != null && e.time >= nowStr) ?? dayEvents[0];
  const openChores = (data?.chores ?? []).filter(
    (c) => !c.done && c.dueDate <= today,
  ).length;
  const dinner = data?.meals.find((m) => m.date === today && m.slot === "dinner");
  // Unpaid bills due today or earlier stay on the widget until marked paid;
  // the overdue ones lead, in red.
  const billsDue = data
    ? unpaidDueOccurrences(data.bills, data.billPayments, today)
    : [];
  const billsOverdue = billsDue.filter((o) => o.overdue);
  const isCompactSize = size === "small" || size === "watch" || size === "watch_round";
  const billsLine =
    billsDue.length > 0 ? (
      <p
        className={`flex min-w-0 items-center gap-1.5 text-xs font-bold ${
          billsOverdue.length > 0 ? "text-red-400" : "text-[var(--dim)]"
        }`}
      >
        <Receipt
          size={13}
          className={`shrink-0 ${billsOverdue.length > 0 ? "text-red-400" : "text-teal-400"}`}
        />
        <span className="min-w-0 truncate">
          {billsOverdue.length > 0
            ? `${billsOverdue.length} bill${billsOverdue.length === 1 ? "" : "s"} overdue`
            : `${billsDue.length} bill${billsDue.length === 1 ? "" : "s"} due today`}
          {/* Compact widgets only get the count — naming bills + amounts
              overflowed the small widget box. */}
          {isCompactSize
            ? ""
            : `: ${billsDue
                .slice(0, 2)
                .map((o) => `${o.bill.name} ${money(o.bill.amountCents)}`)
                .join(", ")}${billsDue.length > 2 ? ` +${billsDue.length - 2} more` : ""}`}
        </span>
      </p>
    ) : null;

  const compact = isCompactSize;

  return (
    <div
      className="h-screen w-screen p-2"
      data-widget={widgetId ?? "default"}
      data-widget-size={size}
    >
      <div className="flex h-full flex-col gap-2 overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 text-[var(--text)]">
        <div className="flex items-center gap-2">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--accent)] text-white">
            <Home size={15} />
          </span>
          <span className="text-sm font-black">Today</span>
          <span className="ml-auto text-xs font-bold text-[var(--dim)]">
            {formatDayShort(today)}
          </span>
        </div>

        {hub.isPending ? (
          <p className="text-sm font-bold text-[var(--dim)]">Loading today…</p>
        ) : hub.isError || !data ? (
          <p className="text-sm font-bold text-[var(--dim)]">
            Open Helpful Hub to see today.
          </p>
        ) : compact ? (
          <>
            {nextEvent ? (
              <div className="min-w-0">
                <p className="text-[11px] font-black tracking-wide text-[var(--dim)] uppercase">
                  {nextEvent.time != null && nextEvent.time >= nowStr && dayEvents.some((e) => e.time != null && e.time >= nowStr)
                    ? "Up next"
                    : "Today"}
                </p>
                <p className="truncate text-base leading-snug font-black">{nextEvent.title}</p>
                <p className="text-sm font-bold text-[var(--dim)] tnum">
                  {nextEvent.allDay ? "All day" : formatTime(nextEvent.time ?? "")} · {dayEvents.length} event
                  {dayEvents.length === 1 ? "" : "s"} today
                </p>
              </div>
            ) : todayHolidays.length > 0 ? (
              <div className="min-w-0">
                <p className="text-[11px] font-black tracking-wide text-[var(--dim)] uppercase">
                  {holidaySectionLabel}
                </p>
                <p className="truncate text-base leading-snug font-black">
                  {todayHolidays.map((h) => h.name).join(" · ")}
                </p>
                <p className="text-sm font-bold text-[var(--dim)] tnum">All day</p>
              </div>
            ) : (
              <p className="text-base leading-snug font-black">
                Nothing on the calendar today
              </p>
            )}
            <div className="mt-auto flex flex-col gap-1">
              {weatherLine}
              {reminderLine}
              {billsLine}
              <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--dim)]">
                <ListChecks size={13} className="text-[var(--accent)]" />
                {openChores} chore{openChores === 1 ? "" : "s"} due
                {dinner ? (
                  <>
                    {" · "}
                    <UtensilsCrossed size={13} className="text-[var(--accent)]" />
                    <span className="min-w-0 truncate">{dinner.dish}</span>
                  </>
                ) : null}
              </p>
            </div>
          </>
        ) : (
          <>
            {dayEvents.length === 0 && todayHolidays.length === 0 ? (
              <p className="font-black">Nothing on the calendar today</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {todayHolidays.map((h) => (
                  <li
                    key={`h-${h.dateKey}-${h.name}`}
                    className="flex items-center gap-2 rounded-xl bg-[var(--surface-2)] px-2.5 py-1.5"
                  >
                    <CalendarDays size={14} className="shrink-0 text-[var(--accent)]" />
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{h.name}</span>
                    <span className="shrink-0 text-xs font-bold text-[var(--dim)]">
                      {holidayKindLabel(h.kind)}
                    </span>
                  </li>
                ))}
                {dayEvents.slice(0, size === "large" ? 5 : 3).map((e) => (
                  <li
                    key={e.id}
                    className="flex items-center gap-2 rounded-xl bg-[var(--surface-2)] px-2.5 py-1.5"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">{e.title}</span>
                    <span className="shrink-0 text-xs font-bold text-[var(--dim)] tnum">
                      {e.allDay ? "All day" : formatTime(e.time ?? "")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {size === "large" ? (
              <div className="flex flex-col gap-1">
                {MEAL_SLOTS.map(({ slot, label }) => {
                  const meal = data.meals.find((m) => m.date === today && m.slot === slot);
                  return (
                    <p key={slot} className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="font-bold text-[var(--dim)]">{label}</span>
                      <span className="min-w-0 truncate font-bold">
                        {meal ? meal.dish : "Not planned"}
                      </span>
                    </p>
                  );
                })}
              </div>
            ) : null}
            <div className="mt-auto flex flex-col gap-1">
              {weatherLine}
              {reminderLine}
              {billsLine}
              <p className="flex items-center gap-1.5 text-xs font-bold text-[var(--dim)]">
                <ListChecks size={13} className="text-[var(--accent)]" />
                {openChores} chore{openChores === 1 ? "" : "s"} due
                {dinner ? (
                  <>
                    {" · Dinner: "}
                    <span className="truncate text-[var(--text)]">{dinner.dish}</span>
                  </>
                ) : null}
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
