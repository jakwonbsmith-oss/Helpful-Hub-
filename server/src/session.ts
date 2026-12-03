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
   90 days; signing out deletes the session row. */

const SESSION_PREFIX = "hh_";
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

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
