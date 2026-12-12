import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/* ------------------------- Households ------------------------- */
/* One row per hub. Every account belongs to exactly one household, and
   every piece of hub data (members, events, bills, lists, settings,
   ...) is stamped with the household it belongs to. Creating an
   account starts a brand-new household (the account becomes its
   owner); joining with an invite code attaches the account to the
   inviter's household instead. */

export const households = sqliteTable("households", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name"),
  /** The household's own color — whole-household events show in this
      color. Defaults to the first palette color no member of the hub
      already uses (see migration 0020); editable in Settings. */
  color: text("color").notNull().default("#38BDF8"),
  /** Account id of the person who created this hub — only they may delete
      it (see deleteHousehold). Null only for hubs created before this
      column existed; migration 0012 backfills those. */
  createdByAccountId: integer("created_by_account_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per active sign-in. Only the SHA-256 hash of the token is
    stored — the token itself is never kept. See server/src/session.ts. */
export const sessions = sqliteTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  accountId: integer("account_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  /** Last time this session was used (any authenticated action call
      refreshes it). A session also ends after 30 days without any
      activity, even though its absolute expiry is 90 days — see
      server/src/session.ts. Null for sessions created before this
      column existed; those count as last active at creation. */
  lastActive: integer("last_active", { mode: "timestamp_ms" }),
});

/** One row per registered passkey (WebAuthn) — sign in with the
    device's fingerprint or face instead of typing a password. Only
    the public key is stored; the private key never leaves the
    person's device. A passkey only ever signs in the account it was
    registered to. Password sign-in is untouched and keeps working. */
export const passkeys = sqliteTable("passkeys", {
  /** The credential id, base64url — also the lookup key at sign-in. */
  id: text("id").primaryKey(),
  accountId: integer("account_id").notNull(),
  /** The credential's public key, base64url. */
  publicKey: text("public_key").notNull(),
  /** Signature counter from the authenticator — updated on every
      successful sign-in; a counter that goes backwards means a cloned
      credential, and sign-in is refused. */
  counter: integer("counter").notNull().default(0),
  /** Transports the authenticator reported (e.g. ["internal","hybrid"]),
      as a JSON array — null when it reported none. */
  transports: text("transports"),
  /** A name for this device's passkey, shown in Settings so the person
      can tell their passkeys apart. */
  name: text("name").notNull().default("This device"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per outstanding WebAuthn challenge — a single-use value the
    server issued and must see signed back. Dead after 5 minutes.
    Registration challenges belong to a signed-in account; authentication
    challenges are anonymous (the account is only known once the
    authenticator answers) and are keyed by a random id the client sends
    back with its response. */
export const passkeyChallenges = sqliteTable("passkey_challenges", {
  id: text("id").primaryKey(),
  accountId: integer("account_id"),
  purpose: text("purpose").notNull(), // "registration" | "authentication"
  challenge: text("challenge").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per emailed password-reset code. Only the SHA-256 hash of the
    6-digit code is stored — the plain code is never saved. Codes expire
    after 15 minutes, are single-use, and die after 5 wrong attempts. */
export const passwordResetCodes = sqliteTable("password_reset_codes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  email: text("email").notNull(), // lowercased, denormalised for lookup
  codeHash: text("code_hash").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  used: integer("used").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per emailed verification code. Only the SHA-256 hash of the
    6-digit code is stored — the plain code is never saved. Codes expire
    after 15 minutes, are single-use, and die after 5 wrong attempts. */
export const emailVerificationCodes = sqliteTable("email_verification_codes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(), // lowercased
  codeHash: text("code_hash").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  used: integer("used").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per email that proved it owns the inbox recently — a verified
    code within the last 30 minutes. Registration consumes the row, so a
    proof can only ever create one account. */
export const verifiedEmails = sqliteTable("verified_emails", {
  email: text("email").primaryKey(), // lowercased
  verifiedAt: integer("verified_at", { mode: "timestamp_ms" }).notNull(),
});

export const familyMembers = sqliteTable("family_members", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  name: text("name").notNull(),
  color: text("color").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const events = sqliteTable("events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  title: text("title").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD, household local wall-clock
  time: text("time"), // HH:MM, null for all-day events
  /** Optional end time (HH:MM, same day, after time). Null when the
      event has no end time or is all day. */
  endTime: text("end_time"),
  /** 1 when the event is all day — it has no time, and its reminder
      fires at 09:00 (the same fixed morning time chores use). */
  allDay: integer("all_day").notNull().default(0),
  /** Legacy per-event color, kept for one release — nothing reads it
      anymore. The color now comes from the attendees (see
      eventAttendees): each person in their own color, or the household
      color when nobody is checked. The server keeps this column filled
      with the derived value so an older bundle still sees the right
      color. */
  color: text("color").notNull(),
  /** Legacy single attendee, kept for one release — see eventAttendees. */
  memberId: integer("member_id"),
  notes: text("notes").notNull().default(""),
  /** Google Calendar event id of this hub event's mirrored copy on the
      connected account's primary calendar, if it was mirrored. */
  googleEventId: text("google_event_id"),
  /** Repeat rule: none | daily | weekly | biweekly | monthly | yearly. A rule is
      stored once on its start date and expands into virtual occurrences
      on the client (see displayEventsOnDay); editing or deleting the
      event always edits or deletes the whole series. */
  repeatPattern: text("repeat_pattern", {
    enum: ["none", "daily", "weekly", "biweekly", "monthly", "yearly"],
  })
    .notNull()
    .default("none"),
  /** Last date the rule repeats on (YYYY-MM-DD), or null for forever. */
  repeatUntil: text("repeat_until"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Who is attending an event: one row per checked person. No rows means
    the whole household. The event's color comes from these people — each
    in their own color, in member order — or the household color when
    nobody is checked. */
export const eventAttendees = sqliteTable(
  "event_attendees",
  {
    eventId: integer("event_id").notNull(),
    memberId: integer("member_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.memberId] })],
);

export const mealPlans = sqliteTable("meal_plans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD
  slot: text("slot", { enum: ["breakfast", "lunch", "dinner"] }).notNull(),
  dish: text("dish").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const chores = sqliteTable("chores", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  title: text("title").notNull(),
  assigneeMemberId: integer("assignee_member_id"),
  dueDate: text("due_date").notNull(), // YYYY-MM-DD
  priority: text("priority", { enum: ["low", "normal", "high"] })
    .notNull()
    .default("normal"),
  // Recurrence: none | daily | weekly | biweekly | monthly | custom_days | every_n_days | yearly.
  // custom_days repeats on the weekdays in recurrenceDays (comma-separated
  // Mon=0..Sun=6); every_n_days repeats every recurrenceIntervalDays days;
  // yearly repeats on the same month and day each year.
  recurrence: text("recurrence", {
    enum: ["none", "daily", "weekly", "biweekly", "monthly", "custom_days", "every_n_days", "yearly"],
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
  householdId: integer("household_id").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** A section inside a list (FOOD / NON FOOD on a grocery list). Empty
    categories stay visible so the section is ready for items. */
export const listCategories = sqliteTable("list_categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  listId: integer("list_id").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const listItems = sqliteTable("list_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  listId: integer("list_id").notNull(),
  /** Section the item sits in; null = uncategorized. */
  categoryId: integer("category_id"),
  text: text("text").notNull(),
  done: integer("done").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const expenses = sqliteTable("expenses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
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

export const categoryCaps = sqliteTable(
  "category_caps",
  {
    householdId: integer("household_id").notNull(),
    category: text("category").notNull(),
    capCents: integer("cap_cents").notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.category] })],
);

export const bills = sqliteTable("bills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  name: text("name").notNull(),
  amountCents: integer("amount_cents").notNull(),
  category: text("category").notNull().default("Bills"),
  memberId: integer("member_id"),
  isShared: integer("is_shared").notNull().default(1),
  dueDay: integer("due_day"),
  reminderTime: text("reminder_time"), // "HH:MM" — when the bill reminder rings on the due day; null = 09:00
  startMonth: text("start_month"), // YYYY-MM — first month the bill counts/shows; null = month it was added
  frequency: text("frequency").notNull().default("monthly"), // monthly | weekly | biweekly | every_x_days | yearly
  frequencyDays: integer("frequency_days"), // only for every_x_days — days between occurrences
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Per-bill split for shared bills: one row per member with their percent
    share of that bill. No rows means the bill splits equally among all
    members (the old behavior). A member with no row on a bill that has
    splits pays 0% of it. */
export const billSplits = sqliteTable("bill_splits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  billId: integer("bill_id").notNull(),
  memberId: integer("member_id").notNull(),
  percent: integer("percent").notNull(),
});

/** One row per paid monthly occurrence of a recurring bill.
    monthKey is YYYY-MM of the occurrence that was paid. An occurrence with
    no row here is unpaid: it stays visible on the Hub and Calendar past its
    due date (shown overdue) until a row is added. */
export const billPayments = sqliteTable("bill_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  billId: integer("bill_id").notNull(),
  monthKey: text("month_key").notNull(), // YYYY-MM
  dueKey: text("due_key"), // YYYY-MM-DD of the occurrence paid; NULL on legacy rows
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per member share paid toward one occurrence of a shared bill.
    The calendar amount for the occurrence is the bill minus the shares
    paid so far. When every share with an amount above 0 is paid, the
    server also records the whole occurrence paid (bill_payments), so the
    bill moves to its paid date like any other paid bill. */
export const billSharePayments = sqliteTable("bill_share_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  billId: integer("bill_id").notNull(),
  monthKey: text("month_key").notNull(), // YYYY-MM
  dueKey: text("due_key"), // YYYY-MM-DD of the occurrence the share was paid for
  memberId: integer("member_id").notNull(),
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
  householdId: integer("household_id").notNull(),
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
  householdId: integer("household_id").notNull(),
  reminderId: integer("reminder_id").notNull(),
  occurrenceKey: text("occurrence_key").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const vehicles = sqliteTable("vehicles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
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
  householdId: integer("household_id").notNull(),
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

/** One row per person who can log in to a household's hub. Multiple people
    each have their own login (name + email + bcrypt password hash — the
    salt is embedded in the hash and the plain password is never stored;
    older rows hold a legacy SHA-256 hash until their owner signs in
    again, when the row is upgraded to bcrypt). The first account in a
    household is its owner; accounts created by joining with an invite
    code record who invited them in invitedByName. Accounts in different
    households never see each other's hub — the hub's data is split per
    household. */
export const accounts = sqliteTable("accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(), // stored lowercased; unique index in migration
  passwordHash: text("password_hash").notNull(),
  passwordSalt: text("password_salt").notNull(),
  /** 1 when the email was verified (a 6-digit code, or Google sign-in).
      Accounts created before verification existed were backfilled to 1. */
  emailVerified: integer("email_verified").notNull().default(0),
  role: text("role", { enum: ["owner", "member"] }).notNull().default("member"),
  invitedByName: text("invited_by_name"), // null for the owner / direct sign-ups
  /** 1 when this login is a Kid — the kid view shows only their own
      day and their own chores, and the server refuses kid accounts
      from financial and admin actions. Only an owner can set this. */
  isKid: integer("is_kid").notNull().default(0),
  /** The family member this login is linked to (for Kid logins) — the
      kid sees that member's chores and events. Null = not linked yet,
      in which case the kid view is an empty state, not the household. */
  memberId: integer("member_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
});

/** One row per invite into a household — the invite loop. A signed-in person
    creates an invite and shares its code; the invited person enters the
    code on the sign-in page, creates their own login in the inviter's
    household, and the invite is consumed (marked accepted) in the same
    transaction, so the code can never be used again — a used code
    reports as expired, exactly like one past its 24 hours. Codes are
    valid for 24 hours from creation, then stop working (see
    INVITE_TTL_MS). They can then create invites of their own, so the
    loop continues person to person. */
export const invites = sqliteTable("invites", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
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

/** One row per web-push subscription (a browser/device that asked for
    push notifications). endpoint is unique: re-subscribing the same
    browser replaces its old row. The p256dh/auth keys are the browser's
    public encryption keys for that subscription — never secrets. */
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per push already sent for a due item, so the periodic
    checker never pushes the same item twice. */
export const pushDeliveries = sqliteTable("push_deliveries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  itemKey: text("item_key").notNull(),
  sentAt: integer("sent_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per account that connected Google Calendar: that account's
    Google OAuth tokens for their own primary calendar. Tokens are
    server-side only — they are never sent to the client and never
    logged. Access tokens expire after an hour and are refreshed with
    the stored refresh token; when Google says the grant is revoked the
    tokens are cleared and the account must reconnect. */
export const googleCalendarConnections = sqliteTable("google_calendar_connections", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  googleEmail: text("google_email").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  tokenExpiresAt: integer("token_expires_at", { mode: "timestamp_ms" }).notNull(),
  lastSyncedAt: integer("last_synced_at", { mode: "timestamp_ms" }),
  lastError: text("last_error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One row per imported Google Calendar event, shared with the whole
    household — every member sees every connected calendar's events,
    labeled with the name of the account that connected it. googleEventId
    is the Google event id (for a recurring series, the per-instance id), so a
    re-import upserts instead of duplicating. lastSeenAt marks the last
    import that returned the event — anything not seen is pruned, so
    events deleted on Google disappear from the hub too. All-day events
    have time null and allDay 1; endDate is Google's exclusive end date
    for all-day events, so a multi-day event covers date .. endDate - 1. */
export const googleCalendarEvents = sqliteTable("google_calendar_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  googleEventId: text("google_event_id").notNull(),
  title: text("title").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD, household local wall-clock
  time: text("time"), // HH:MM, null for all-day events
  allDay: integer("all_day").notNull().default(0),
  endDate: text("end_date"), // exclusive end date for all-day events
  endTime: text("end_time"), // HH:MM end for timed events, null otherwise
  notes: text("notes").notNull().default(""),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Short-lived CSRF states for the Google Calendar connect flow: the
    server hands the browser an authorization URL with one of these,
    Google sends it back to /google-calendar-callback, and the state
    row says which account the code belongs to. 10-minute expiry. */
export const googleCalendarOauthStates = sqliteTable("google_calendar_oauth_states", {
  state: text("state").primaryKey(),
  accountId: integer("account_id").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});

/** One row per watched stock ticker — each person watches up to 5
    tickers on the Home Hub (see MAX_WATCHED_STOCKS in stocks.ts). The
    symbol is stored uppercased (e.g. "AAPL"); the price itself is
    fetched live, never stored. */
export const stockPicks = sqliteTable(
  "stock_picks",
  {
    accountId: integer("account_id").notNull(),
    symbol: text("symbol").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.symbol] })],
);

/** One row per stock price reminder ("tell me when AAPL hits $200").
    direction is "above" or "below". fired is set the first time the
    push sweep sees the price cross the target, so an alert only ever
    notifies once. targetPriceCents is integer cents so comparisons
    never fight floating point. */
export const stockAlerts = sqliteTable("stock_alerts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  symbol: text("symbol").notNull(),
  targetPriceCents: integer("target_price_cents").notNull(),
  direction: text("direction", { enum: ["above", "below"] }).notNull(),
  fired: integer("fired").notNull().default(0),
  firedAt: integer("fired_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Per-household key/value settings (monthly budget, weather location,
    household name, home hub layout, tip jar, contact email, ...). The
    key is unique within a household, not globally. */
export const settings = sqliteTable(
  "settings",
  {
    householdId: integer("household_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.key] })],
);

/** Hub News: one row per change in the hub (added / edited / deleted /
    checked off) for events, bills, chores, meals, lists, and auto
    services. actorName is snapshotted at write time so the card reads
    right even if the account is later renamed or removed. itemId /
    itemDate remember what the entry is about (the item's id, plus its
    date for date-based items like events and meals) so tapping the entry
    can open it; old rows have NULLs and simply don't navigate. Only the last
    ~50 rows per household are kept (the app prunes older ones on write). */
export const hubActivity = sqliteTable("hub_activity", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  householdId: integer("household_id").notNull(),
  accountId: integer("account_id"),
  actorName: text("actor_name").notNull(),
  verb: text("verb", { enum: ["added", "edited", "deleted", "checked off"] }).notNull(),
  itemType: text("item_type", {
    enum: ["event", "bill", "chore", "meal", "list", "auto service"],
  }).notNull(),
  itemTitle: text("item_title").notNull(),
  itemId: integer("item_id"),
  itemDate: text("item_date"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
