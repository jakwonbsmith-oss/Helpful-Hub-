import { eq } from "drizzle-orm";
import * as schema from "./schema";

/* ------------------------- Sessions ------------------------- */
/* A signed-in device holds a session token (returned by login /
   register / Google sign-in / join). The token itself is never stored
   — only its SHA-256 hash lives in the sessions table — so a database
   read alone can't impersonate anyone. The token is sent as
   `Authorization: Bearer <token>` with every action call; the server
   resolves it to the account and that account's household, and every
   data action is scoped to that household only. Sessions expire after
   90 days no matter what — and they also end after 30 days without
   any use (see INACTIVITY_TTL_MS): every successful validation
   refreshes `last_active`, so people who open the app regularly never
   notice the inactivity limit, and only a full month away logs
   someone out. Signing out deletes the session row. */

const SESSION_PREFIX = "hh_";
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** A session ends after this long without any use, even before its
    90-day absolute expiry. */
const INACTIVITY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** How often a validation refreshes `last_active` at most — the stamp
    only needs day-level accuracy for a 30-day limit, so a write on
    every single call would be waste for no benefit. */
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newSessionToken(): string {
  return `${SESSION_PREFIX}${randomHex(32)}`;
}

export async function createSession(db: any, accountId: number): Promise<string> {
  const token = newSessionToken();
  const tokenHash = await sha256Hex(token);
  await db.insert(schema.sessions).values({
    tokenHash,
    accountId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    lastActive: new Date(),
  });
  return token;
}

export async function resolveSession(
  db: any,
  token: string | null | undefined,
): Promise<{ account: typeof schema.accounts.$inferSelect; householdId: number } | null> {
  if (!token || !token.startsWith(SESSION_PREFIX)) return null;
  const tokenHash = await sha256Hex(token);
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, tokenHash));
  const session = rows[0];
  if (!session || session.expiresAt.getTime() < Date.now()) return null;
  // Inactivity logout: 30 days without any use ends the session even
  // before its 90-day absolute expiry. Sessions created before
  // `last_active` existed count as last active at creation (the
  // migration backfills it that way, and null falls back to it here).
  const lastActiveMs = session.lastActive ? session.lastActive.getTime() : session.createdAt.getTime();
  if (lastActiveMs < Date.now() - INACTIVITY_TTL_MS) return null;
  // This call proves the app is being used — refresh the stamp so an
  // active person never trips the limit. Throttled to once an hour so
  // validation doesn't write on every single call, and best-effort:
  // a failed touch must never break a valid sign-in.
  if (lastActiveMs < Date.now() - TOUCH_INTERVAL_MS) {
    try {
      await db
        .update(schema.sessions)
        .set({ lastActive: new Date() })
        .where(eq(schema.sessions.tokenHash, tokenHash));
    } catch {
      // Ignore — the session is still valid; the stamp just stays old.
    }
  }
  const accounts = await db
    .select()
    .from(schema.accounts)
    .where(eq(schema.accounts.id, session.accountId));
  const account = accounts[0];
  if (!account || account.householdId == null) return null;
  return { account, householdId: account.householdId };
}

export async function deleteSession(db: any, token: string | null | undefined): Promise<void> {
  if (!token || !token.startsWith(SESSION_PREFIX)) return;
  const tokenHash = await sha256Hex(token);
  await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, tokenHash));
}
