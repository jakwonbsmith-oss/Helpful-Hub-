-- Passkeys (WebAuthn): sign in with the device's fingerprint or face
-- instead of typing a password. One row per registered credential.
-- Only the public key is stored — the private key never leaves the
-- person's device, and a passkey only ever signs in the account it
-- was registered to. Password sign-in is untouched and keeps working.
CREATE TABLE `passkeys` (
  `id` text PRIMARY KEY,
  `account_id` integer NOT NULL,
  `public_key` text NOT NULL,
  `counter` integer NOT NULL DEFAULT 0,
  `transports` text,
  `name` text NOT NULL DEFAULT 'This device',
  `created_at` integer NOT NULL
);
--> statement-breakpoint
-- Short-lived WebAuthn challenges: one row per options call, single-use,
-- dead after 5 minutes. Registration challenges belong to a signed-in
-- account; authentication challenges are anonymous (the account is only
-- known once the authenticator answers) and are keyed by a random id
-- the client sends back with its response.
CREATE TABLE `passkey_challenges` (
  `id` text PRIMARY KEY,
  `account_id` integer,
  `purpose` text NOT NULL,
  `challenge` text NOT NULL,
  `expires_at` integer NOT NULL,
  `created_at` integer NOT NULL
);
