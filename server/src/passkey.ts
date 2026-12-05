/* Passkeys (WebAuthn): sign in with the device's fingerprint or face
   instead of typing a password. The browser asks the device's own
   authenticator (Touch ID / Face ID / Android fingerprint) to sign a
   one-time challenge; the server verifies that signature against the
   public key stored at registration. Only the public key is ever
   stored — the private key never leaves the person's device — and a
   passkey only ever signs in the account it was registered to.
   Password sign-in is untouched and keeps working alongside this.

   The relying party is this app's origin domain. Passkeys are tied to
   it: if the app ever moves to a custom domain, people must register
   their passkeys again on the new domain — credentials can't migrate
   across RP IDs. RP_ID / expected origin can be overridden by env for
   local testing (WEBAUTHN_RP_ID / WEBAUTHN_ORIGIN). */

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from "@simplewebauthn/server";

const RP_NAME = "Helpful Hub";
const RP_ID = process.env.WEBAUTHN_RP_ID?.trim() || "helpful-hub.onrender.com";
const EXPECTED_ORIGIN = process.env.WEBAUTHN_ORIGIN?.trim() || "https://helpful-hub.onrender.com";

/** Challenges live for 5 minutes and are single-use — the row is
    deleted as soon as its response is checked, good or bad. */
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function publicKeyToBase64url(publicKey: Uint8Array): string {
  return Buffer.from(publicKey).toString("base64url");
}

export function base64urlToPublicKey(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, "base64url"));
}

/** Registration options for a signed-in account. Discoverable
    credentials are preferred so the same passkey can sign the person
    in later without them typing their email first. */
export async function newRegistrationOptions(
  account: { id: number; name: string; email: string },
  excludeCredentialIds: string[],
) {
  return generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: RP_ID,
    userID: new TextEncoder().encode(String(account.id)),
    userName: account.email,
    userDisplayName: account.name,
    attestationType: "none",
    authenticatorSelection: { residentKey: "preferred", userVerification: "preferred" },
    excludeCredentials: excludeCredentialIds.map((id) => ({ id })),
  });
}

/** Authentication options for the sign-in page. No allowCredentials:
    the authenticator offers its discoverable passkeys and the response
    says which account answered, so the person never types an email. */
export async function newAuthenticationOptions() {
  return generateAuthenticationOptions({
    rpID: RP_ID,
    userVerification: "preferred",
  });
}

/** Verifies a registration response against the challenge the server
    issued. Throws (plain language) unless the authenticator genuinely
    signed the challenge for this app. Returns the credential to store. */
export async function verifyNewPasskey(
  challenge: string,
  response: RegistrationResponseJSON,
): Promise<WebAuthnCredential> {
  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: EXPECTED_ORIGIN,
    expectedRPID: RP_ID,
  });
  if (!verified || !registrationInfo) {
    throw new Error("That fingerprint sign-in couldn't be verified. Try again.");
  }
  return registrationInfo.credential;
}

/** Verifies an authentication response against the challenge the server
    issued and the stored credential for the account that answered.
    Throws unless the signature, origin, RP ID, challenge, and the
    counter all check out — a counter that goes backwards means a
    cloned credential, and sign-in is refused. Returns the new counter
    to store. */
export async function verifyPasskeySignIn(
  challenge: string,
  credential: WebAuthnCredential,
  response: AuthenticationResponseJSON,
): Promise<{ newCounter: number }> {
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: EXPECTED_ORIGIN,
    expectedRPID: RP_ID,
    credential,
  });
  if (!verified) {
    throw new Error("That fingerprint sign-in couldn't be verified. Try again.");
  }
  return { newCounter: authenticationInfo.newCounter };
}
