import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const familyMembers = sqliteTable("family_members", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  color: text("color").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const events = sqliteTable("events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD, household local wall-clock
  time: text("time").notNull(), // HH:MM
  color: text("color").notNull(),
  memberId: integer("member_id"),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const mealPlans = sqliteTable("meal_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull(), // YYYY-MM-DD
  slot: text("slot", { enum: ["breakfast", "lunch", "dinner"] }).notNull(),
  dish: text("dish").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const chores = sqliteTable("chores", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  assigneeMemberId: integer("assignee_member_id"),
  dueDate: text("due_date").notNull(), // YYYY-MM-DD
  priority: text("priority", { enum: ["low", "normal", "high"] })
    .notNull()
    .default("normal"),
  // Recurrence: none | daily | weekly | biweekly | monthly | custom_days | every_n_days.
  // custom_days repeats on the weekdays in recurrenceDays (comma-separated
  // Mon=0..Sun=6); every_n_days repeats every recurrenceIntervalDays days.
  recurrence: text("recurrence", {
    enum: ["none", "daily", "weekly", "biweekly", "monthly", "custom_days", "every_n_days"],
  })
    .notNull()
    .default("none"),
  recurrenceDays: text("recurrence_days"), // e.g. "0,2,4" for Mon/Wed/Fri; null unless custom_days
  recurrenceIntervalDays: integer("recurrence_interval_days"), // null unless every_n_days
  done: integer("done").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const lists = sqliteTable("lists", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const listItems = sqliteTable("list_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  listId: integer("list_id").notNull(),
  text: text("text").notNull(),
  done: integer("done").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const expenses = sqliteTable("expenses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  label: text("label").notNull(),
  amountCents: integer("amount_cents").notNull(),
  category: text("category").notNull().default("General"),
  date: text("date").notNull(), // YYYY-MM-DD
  memberId: integer("member_id"),
  isShared: integer("is_shared").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const categoryCaps = sqliteTable("category_caps", {
  category: text("category").primaryKey(),
  capCents: integer("cap_cents").notNull(),
});

export const bills = sqliteTable("bills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  amountCents: integer("amount_cents").notNull(),
  category: text("category").notNull().default("Bills"),
  memberId: integer("member_id"),
  isShared: integer("is_shared").notNull().default(1),
  dueDay: integer("due_day"),
  startMonth: text("start_month"), // YYYY-MM — first month the bill counts/shows; null = month it was added
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per paid monthly occurrence of a recurring bill.
    monthKey is YYYY-MM of the occurrence that was paid. An occurrence with
    no row here is unpaid: it stays visible on the Hub and Calendar past its
    due date (shown overdue) until a row is added. */
export const billPayments = sqliteTable("bill_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  billId: integer("bill_id").notNull(),
  monthKey: text("month_key").notNull(), // YYYY-MM
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Up to 3 reminders per dated item. item_type is event | chore | bill | meal.
    item_key is the stable item identifier: the numeric id as a string for
    events, chores and bills, and "YYYY-MM-DD:slot" for meals. A reminder
    fires offset_minutes before the item is due. */
export const reminders = sqliteTable("reminders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  itemType: text("item_type").notNull(),
  itemKey: text("item_key").notNull(),
  offsetMinutes: integer("offset_minutes").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per dismissed firing of a reminder. occurrence_key identifies
    the firing: the due date (YYYY-MM-DD) for events/chores, the month
    (YYYY-MM) for bills, and "YYYY-MM-DD:slot" for meals. */
export const reminderDismissals = sqliteTable("reminder_dismissals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  reminderId: integer("reminder_id").notNull(),
  occurrenceKey: text("occurrence_key").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const vehicles = sqliteTable("vehicles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(), // nickname / display name, e.g. "Family SUV"
  year: integer("year"),
  make: text("make").notNull().default(""),
  model: text("model").notNull().default(""),
  mileage: integer("mileage"), // current odometer, nullable if unknown
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const autoTasks = sqliteTable("auto_tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  vehicleId: integer("vehicle_id").notNull(),
  title: text("title").notNull(), // service name, e.g. "Oil Change"
  dueDate: text("due_date").notNull(), // YYYY-MM-DD
  dueMileage: integer("due_mileage"),
  costCents: integer("cost_cents"),
  notes: text("notes").notNull().default(""),
  done: integer("done").notNull().default(0),
  completedDate: text("completed_date"), // YYYY-MM-DD when marked done
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per person who can log in to the hub. Multiple people each
    have their own login (name + email + salted password hash — the plain
    password is never stored). The first account created is the owner;
    accounts created by joining with an invite code record who invited
    them in invitedByName. All accounts open the same shared household
    hub — the hub's data is not split per account. */
export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull(), // stored lowercased; unique index in migration
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  role: text("role", { enum: ["owner", "member"] }).notNull().default("member"),
  invitedByName: text("invited_by_name"), // null for the owner / direct sign-ups
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
});

/** One row per invite into the hub — the invite loop. A signed-in person
    creates an invite and shares its code; the invited person enters the
    code on the sign-in page, creates their own login, and the invite is
    marked accepted. They can then create invites of their own, so the
    loop continues person to person. */
export const invites = sqliteTable("invites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  code: text("code").notNull(), // e.g. "HUB-K7M2QX" — unique index in migration
  createdByName: text("created_by_name").notNull(),
  createdByEmail: text("created_by_email").notNull(),
  inviteeName: text("invitee_name"),
  inviteeEmail: text("invitee_email"),
  status: text("status", { enum: ["pending", "accepted", "revoked"] })
    .notNull()
    .default("pending"),
  acceptedByName: text("accepted_by_name"),
  acceptedByEmail: text("accepted_by_email"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
