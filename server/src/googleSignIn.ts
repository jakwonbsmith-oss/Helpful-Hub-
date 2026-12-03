/* Google sign-in verification — server side.
 *
 * SECURITY: the browser's Google button hands the client an ID token
 * (response.credential), a JWT signed by Google. The client must NEVER
 * be trusted to say who signed in: decoding the token with atob() in
 * the browser proves nothing, and the old googleAccount action accepted
 * a client-supplied {name, email} at face value — anyone could POST any
 * email and get a full session for that account, no Google interaction
 * at all. This module verifies the token against Google before the
 * server believes any of it.
 *
 * Verification uses Google's tokeninfo endpoint: it checks the token
 * signature itself (Google only returns 200 for a token it actually
 * signed), and we additionally require the audience to be OUR sign-in
 * client, the issuer to be Google, the email to be verified, and the
 * token to be unexpired. The email and name are taken ONLY from the
 * verified token response, never from client-supplied args. Any failure
 * — unreachable tokeninfo, bad response, mismatched audience, expired
 * token, unverified email — fails closed with no session.
 *
 * The expected audience is the Google SIGN-IN OAuth client (the one the
 * Continue with Google button uses), NOT the separate Calendar OAuth
 * client created for calendar sync. The value must match the client_id
 * in client/src/SignIn.tsx; GOOGLE_SIGN_IN_CLIENT_ID in env overrides
 * it if the client ever rotates. No new env var is required. */

const GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";
const TOKENINFO_TIMEOUT_MS = 10_000;

/** The Google sign-in OAuth client id. Must match client/src/SignIn.tsx. */
export const GOOGLE_SIGN_IN_CLIENT_ID =
  process.env.GOOGLE_SIGN_IN_CLIENT_ID?.trim() ||
  "475985197461-fej4mi0hs0co72l9h7olr92k7281d7eu.apps.googleusercontent.com";

export type VerifiedGoogleIdentity = {
  email: string;
  /** Display name from the token, or "" when Google didn't include one. */
  name: string;
};

/**
 * Verify a Google ID token and return the identity Google vouches for.
 * Throws on any failure — callers must not create a session.
 */
export async function verifyGoogleIdToken(
  credential: string,
): Promise<VerifiedGoogleIdentity> {
  const fail = () => {
    throw new Error("Google sign-in couldn't be verified. Try again, or sign in with email.");
  };
  if (!credential || typeof credential !== "string") fail();
  let res: Response;
  try {
    res = await fetch(
      `${GOOGLE_TOKENINFO_URL}?id_token=${encodeURIComponent(credential)}`,
      { signal: AbortSignal.timeout(TOKENINFO_TIMEOUT_MS) },
    );
  } catch {
    fail();
  }
  if (!res!.ok) fail();
  let body: any;
  try {
    body = await res!.json();
  } catch {
    fail();
  }
  // Google only answers 200 for a token it signed, but still require
  // the audience, issuer, verified email, and expiry to match ours.
  if (body?.aud !== GOOGLE_SIGN_IN_CLIENT_ID) fail();
  const iss = typeof body?.iss === "string" ? body.iss : "";
  if (iss !== "https://accounts.google.com" && iss !== "accounts.google.com") fail();
  if (body?.email_verified !== "true" && body?.email_verified !== true) fail();
  const exp = Number(body?.exp);
  if (!Number.isFinite(exp) || exp * 1000 <= Date.now()) fail();
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!email) fail();
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  return { email, name };
}
