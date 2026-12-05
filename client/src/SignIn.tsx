import { useEffect, useRef, useState, type FormEvent } from "react";

import { Eye, EyeOff, Fingerprint, Home, Moon, Sun, Ticket, User, X } from "lucide-react";
import {
  browserSupportsWebAuthn,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { FIELDS } from "./fields";

import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { signinPhotoForDate } from "./signinPhoto";



export type AuthUser = {
  id?: number;
  name: string;
  email: string;
  role?: "owner" | "member";
  /** True when this login is flagged as a Kid — the kid view shows only
      their own day and their own chores. */
  isKid?: boolean;
  /** Session token for this device — stored with the user and sent with
      every call so the server knows whose household to serve. */
  sessionToken?: string;
};

type InviteCheck = ApiResponse<typeof api, "checkInvite">;

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5 text-[var(--text)] placeholder:text-[var(--dim)]";
const labelCls = "mb-1 block text-sm font-bold text-[var(--dim)]";
const errCls = "mt-1 text-sm font-bold text-red-400";

function validEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

function initials(name: string, email: string): string {
  const src = name.trim() || email.split("@")[0] || "?";
  const parts = src.replace(/[._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.charAt(0) ?? "?";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? "") : "";
  return (first + last).toUpperCase();
}

function scorePassword(v: string): number {
  let s = 0;
  if (v.length >= 8) s++;
  if (v.length >= 12) s++;
  if (/[a-z]/.test(v) && /[A-Z]/.test(v)) s++;
  if (/\d/.test(v)) s++;
  if (/[^A-Za-z0-9]/.test(v)) s++;
  return s;
}

const STRENGTH_LABELS = ["Too short", "Weak", "Okay", "Good", "Strong", "Excellent"];

/** An invite code can arrive in the page address (?invite=HUB-XXXXXX or
    #invite=HUB-XXXXXX) when someone shares a link; manual entry on the
    Join view is the fallback that always works. */
function inviteCodeFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromSearch = params.get("invite") ?? params.get("code");
    if (fromSearch) return fromSearch;
    const hash = window.location.hash.replace(/^#/, "");
    const hashParams = new URLSearchParams(hash);
    return hashParams.get("invite") ?? hashParams.get("code") ?? "";
  } catch {
    return "";
  }
}

function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9Z" />
      <path fill="#FF3D00" d="m6.2 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.2 14.7Z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44Z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9Z" />
    </svg>
  );
}

export function SignInGate({
  onSignIn,
  theme,
  onToggleTheme,
}: {
  onSignIn: (user: AuthUser) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}) {
  const urlCode = inviteCodeFromUrl();
  // The top photo follows the season: a holiday photo in the two weeks
  // before a holiday, otherwise one of the default home interiors that
  // changes day to day.
  const signinPhoto = signinPhotoForDate();
  const [view, setView] = useState<"auth" | "reset" | "join">(urlCode ? "join" : "auth");
  const [mode, setMode] = useState<"signin" | "create">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; email?: string; password?: string }>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [googleOpen, setGoogleOpen] = useState(false);
  // Fingerprint / face sign-in (passkeys): only offered when this
  // browser can do platform authentication. The button stays hidden
  // otherwise, with no error — the password still works.
  const [passkeySupported, setPasskeySupported] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  // The Google callback below lives inside a useEffect, so it would
  // capture a stale passkeySupported — the ref always holds the
  // current value for the creation-time offer.
  const passkeySupportedRef = useRef(false);
  useEffect(() => {
    passkeySupportedRef.current = passkeySupported;
  }, [passkeySupported]);
  // Fingerprint offer at account creation: after a new account is
  // created (email, Google, or invite join), the account waits here
  // while the person is offered fingerprint setup — once, at creation
  // time only, never on a returning sign-in. Skipping (or a failed
  // setup) always goes straight into the hub.
  const [pendingAccount, setPendingAccount] = useState<AuthUser | null>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerError, setOfferError] = useState("");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const ok = browserSupportsWebAuthn() && (await platformAuthenticatorIsAvailable());
        if (!cancelled) setPasskeySupported(ok);
      } catch {
        if (!cancelled) setPasskeySupported(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  // Forgot password: two steps — ask for a 6-digit code by email, then
  // enter the code with a new password. Codes are emailed by the server
  // from the app owner's Gmail and expire after 15 minutes.
  const [resetStep, setResetStep] = useState<"email" | "code" | "done">("email");
  const [resetEmail, setResetEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetShowPw, setResetShowPw] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetNote, setResetNote] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  // Email verification for Create account: after the name/email/password
  // form is valid, a 6-digit code is emailed first; the account is only
  // created once the code is entered. Same pattern as the password reset.
  const [verifyStep, setVerifyStep] = useState<"form" | "code">("form");
  const [verifyCode, setVerifyCode] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const [verifyNote, setVerifyNote] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyCooldown, setVerifyCooldown] = useState(0);
  // Email verification for Join with an invite code: same pattern —
  // after the invite is checked and the join form is valid, a code is
  // emailed first; joining only happens once the code is entered.
  const [joinVerifyStep, setJoinVerifyStep] = useState<"form" | "code">("form");
  const [joinVerifyCode, setJoinVerifyCode] = useState("");
  const [joinVerifyError, setJoinVerifyError] = useState("");
  const [joinVerifyNote, setJoinVerifyNote] = useState("");
  const [joinVerifyBusy, setJoinVerifyBusy] = useState(false);
  const [joinVerifyCooldown, setJoinVerifyCooldown] = useState(0);
  // Join with an invite code (the invite loop's entry point).
  const [joinCode, setJoinCode] = useState(urlCode.toUpperCase());
  const [joinCheck, setJoinCheck] = useState<InviteCheck | null>(null);
  const [joinChecking, setJoinChecking] = useState(false);
  const [joinName, setJoinName] = useState("");
  const [joinEmail, setJoinEmail] = useState("");
  const [joinPassword, setJoinPassword] = useState("");
  const [joinShowPw, setJoinShowPw] = useState(false);
  const [joinErrors, setJoinErrors] = useState<{ name?: string; email?: string; password?: string }>({});
  const [joinFormError, setJoinFormError] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);
const googleBtnRef = useRef<HTMLDivElement>(null);
  const creating = mode === "create";
  const strength = scorePassword(password);
  const strengthPct = password.length === 0 ? 0 : Math.max(10, strength * 20);
  const joinStrength = scorePassword(joinPassword);

  const switchMode = (next: "signin" | "create") => {
    setMode(next);
    setErrors({});
    setFormError("");
    resetVerifyState();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (creating && name.trim().length < 2) next.name = "Enter your name.";
    if (!validEmail(email)) next.email = "Enter a valid email address.";
    if (creating) {
      if (password.length < 8) next.password = "Password needs at least 8 characters.";
    } else if (password.length === 0) {
      next.password = "Enter your password.";
    }
    setErrors(next);
    setFormError("");
    if (Object.keys(next).length > 0) return;
    if (creating) {
      // Create account verifies the email first — the account itself is
      // only created after the code step (see submitVerifyCode).
      void sendVerifyCode();
      return;
    }
    setBusy(true);
    try {
      const account = await api.loginAccount({ email: email.trim(), password });
      setBusy(false);
      onSignIn({ id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid, sessionToken: account.sessionToken });
    } catch (err) {
      setBusy(false);
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check your connection and try again.",
      );
    }
  };

  const resetVerifyState = () => {
    setVerifyStep("form");
    setVerifyCode("");
    setVerifyError("");
    setVerifyNote("");
    setVerifyCooldown(0);
  };

  /** Fingerprint / face sign-in: the device signs a one-time challenge
      the server issued, and the server verifies it against the stored
      passkey — no email typed, no password. A cancelled prompt is a
      plain message, not an error. */
  const signInWithPasskey = async () => {
    setFormError("");
    setPasskeyBusy(true);
    try {
      const { challengeId, options } = await api.passkeyAuthenticationOptions({});
      const response = await startAuthentication({
        optionsJSON: options as PublicKeyCredentialRequestOptionsJSON,
      });
      const account = await api.passkeyAuthenticate({ challengeId, response });
      setPasskeyBusy(false);
      onSignIn({ id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid, sessionToken: account.sessionToken });
    } catch (err: any) {
      setPasskeyBusy(false);
      setFormError(
        err?.name === "NotAllowedError"
          ? "Fingerprint sign-in was cancelled."
          : err instanceof Error && err.message
            ? err.message
            : "Fingerprint sign-in didn't work. Try your password instead.",
      );
    }
  };

  /** After a new account is created: offer fingerprint setup once, if
      this browser can do it — otherwise go straight into the hub, like
      today. The passkey registration calls send the session token the
      api proxy reads from localStorage, so the session is stored first
      (the same value App's signIn writes again when the offer is
      resolved); the account is already created and signed in at this
      point, the offer only decides whether a passkey is added now. */
  const enterHubAfterCreation = (account: AuthUser) => {
    if (!passkeySupportedRef.current) {
      onSignIn(account);
      return;
    }
    try {
      localStorage.setItem("hearth-auth-user", JSON.stringify(account));
    } catch {
      // Storage unavailable — registration will fail and the offer
      // falls back to entering the hub, so this never traps anyone.
    }
    setOfferError("");
    setPendingAccount(account);
  };

  /** Runs the same passkey registration Settings uses (same server
      actions, same "This device" name), then enters the hub. A
      cancelled or failed setup shows a plain message and a way in —
      it never blocks getting to the hub. */
  const setUpFingerprintNow = async () => {
    if (!pendingAccount) return;
    setOfferError("");
    setOfferBusy(true);
    try {
      const { options } = await api.passkeyRegistrationOptions({});
      const response = await startRegistration({
        optionsJSON: options as PublicKeyCredentialCreationOptionsJSON,
      });
      await api.passkeyRegister({ name: "This device", response });
      setOfferBusy(false);
      const account = pendingAccount;
      setPendingAccount(null);
      onSignIn(account);
    } catch (err: any) {
      setOfferBusy(false);
      setOfferError(
        err?.name === "NotAllowedError"
          ? "Fingerprint setup was cancelled."
          : err?.message || "Couldn't add fingerprint sign-in. You can add it later in Settings.",
      );
    }
  };

  const skipFingerprintOffer = () => {
    if (!pendingAccount) return;
    const account = pendingAccount;
    setPendingAccount(null);
    onSignIn(account);
  };

  const resetJoinVerifyState = () => {
    setJoinVerifyStep("form");
    setJoinVerifyCode("");
    setJoinVerifyError("");
    setJoinVerifyNote("");
    setJoinVerifyCooldown(0);
  };

  const sendVerifyCode = async () => {
    setVerifyError("");
    setVerifyNote("");
    setVerifyBusy(true);
    try {
      await api.requestEmailVerification({ email: email.trim() });
      setVerifyBusy(false);
      setVerifyStep("code");
      setVerifyNote(`Code sent — check ${email.trim()} for your 6-digit code. It expires in 15 minutes. If you don't see it, check your spam folder.`);
      setVerifyCooldown(60);
    } catch (err) {
      setVerifyBusy(false);
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check your connection and try again.",
      );
    }
  };

  const submitVerifyCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = verifyCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setVerifyError("Enter the 6-digit code from your email.");
      return;
    }
    setVerifyError("");
    setVerifyNote("");
    setVerifyBusy(true);
    try {
      await api.verifyEmailCode({ email: email.trim(), code });
      const account = await api.registerAccount({ name: name.trim(), email: email.trim(), password });
      setVerifyBusy(false);
      enterHubAfterCreation({ id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid, sessionToken: account.sessionToken });
    } catch (err) {
      setVerifyBusy(false);
      setVerifyError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check the code and try again.",
      );
    }
  };

  const resetResetState = () => {
    setResetStep("email");
    setResetCode("");
    setResetNewPassword("");
    setResetShowPw(false);
    setResetError("");
    setResetNote("");
    setResendCooldown(0);
  };

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (verifyCooldown <= 0) return;
    const timer = window.setTimeout(() => setVerifyCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [verifyCooldown]);

  useEffect(() => {
    if (joinVerifyCooldown <= 0) return;
    const timer = window.setTimeout(() => setJoinVerifyCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [joinVerifyCooldown]);

  const sendResetCode = async () => {
    if (!validEmail(resetEmail)) {
      setResetError("Enter a valid email address.");
      return;
    }
    setResetError("");
    setResetNote("");
    setResetBusy(true);
    try {
      await api.requestPasswordReset({ email: resetEmail.trim() });
      setResetBusy(false);
      setResetStep("code");
      setResetNote(`Code sent — check ${resetEmail.trim()} for your 6-digit code. It expires in 15 minutes. If you don't see it, check your spam folder.`);
      setResendCooldown(60);
    } catch (err) {
      setResetBusy(false);
      setResetError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check your connection and try again.",
      );
    }
  };

  const submitReset = (e: FormEvent) => {
    e.preventDefault();
    void sendResetCode();
  };

  const submitResetCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = resetCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setResetError("Enter the 6-digit code from your email.");
      return;
    }
    if (resetNewPassword.length < 8) {
      setResetError("Your new password needs at least 8 characters.");
      return;
    }
    setResetError("");
    setResetNote("");
    setResetBusy(true);
    try {
      await api.resetPassword({ email: resetEmail.trim(), code, newPassword: resetNewPassword });
      setResetBusy(false);
      setResetStep("done");
    } catch (err) {
      setResetBusy(false);
      setResetError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check the code and try again.",
      );
    }
  };

    useEffect(() => {
    if (view !== "auth") return;
    const clientId = "475985197461-fej4mi0hs0co72l9h7olr92k7281d7eu.apps.googleusercontent.com";


    const handleCredential = async (response: { credential?: string }) => {
      if (!response.credential) return;
      setFormError("");
      setBusy(true);
      try {
        // Send ONLY the ID token. The server verifies it with Google
        // (signature, audience, expiry, verified email) and takes the
        // email/name from the verified token — never trust a decoded
        // token or a client-supplied email here.
        const account = await api.googleAccount({ credential: response.credential });
        setBusy(false);
        const user = { id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid, sessionToken: account.sessionToken };
        // Google sign-in only offers fingerprint setup when the account
        // was just created (isNewAccount) — a returning sign-in goes
        // straight in, like today.
        if (account.isNewAccount) enterHubAfterCreation(user);
        else onSignIn(user);
      } catch (err) {
        setBusy(false);
        setFormError(
          err instanceof Error && err.message
            ? err.message
            : "Google sign-in didn't work. Try again, or sign in with email.",
        );
      }
    };

    const initGoogle = () => {
      const g = (window as unknown as { google?: { accounts?: { id?: { initialize: (c: unknown) => void; renderButton: (el: HTMLElement, o: unknown) => void } } } }).google;
      if (!g?.accounts?.id || !googleBtnRef.current) return false;
      g.accounts.id.initialize({ client_id: clientId, callback: handleCredential });
      googleBtnRef.current.innerHTML = "";
      g.accounts.id.renderButton(googleBtnRef.current, {
        theme: theme === "dark" ? "filled_black" : "outline",
        size: "large",
        width: 340,
        text: "continue_with",
      });
      return true;
    };

    if (!initGoogle()) {
      const timer = window.setInterval(() => {
        if (initGoogle()) window.clearInterval(timer);
      }, 250);
      return () => window.clearInterval(timer);
    }
  }, [view, theme, onSignIn]);


  const checkJoinCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      setJoinCheck({
        valid: false,
        inviterName: null,
        householdName: null,
        inviteeName: null,
        inviteeEmail: null,
        message: "Enter the invite code first — it looks like HUB-K7M2QX.",
      });
      return;
    }
    setJoinChecking(true);
    setJoinFormError("");
    resetJoinVerifyState();
    try {
      const result = await api.checkInvite({ code });
      setJoinCheck(result);
      if (result.valid) {
        if (result.inviteeName) setJoinName((prev) => prev || result.inviteeName || "");
        if (result.inviteeEmail) setJoinEmail((prev) => prev || result.inviteeEmail || "");
      }
    } catch {
      setJoinCheck({
        valid: false,
        inviterName: null,
        householdName: null,
        inviteeName: null,
        inviteeEmail: null,
        message: "That code couldn't be checked. Check your connection and try again.",
      });
    }
    setJoinChecking(false);
  };

  const submitJoin = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof joinErrors = {};
    if (joinName.trim().length < 2) next.name = "Enter your name.";
    if (!validEmail(joinEmail)) next.email = "Enter a valid email address.";
    if (joinPassword.length < 8) next.password = "Password needs at least 8 characters.";
    setJoinErrors(next);
    setJoinFormError("");
    if (Object.keys(next).length > 0) return;
    // Joining verifies the email first — the account itself is only
    // created after the code step (see submitJoinVerifyCode).
    void sendJoinVerifyCode();
  };

  const sendJoinVerifyCode = async () => {
    setJoinVerifyError("");
    setJoinVerifyNote("");
    setJoinBusy(true);
    try {
      await api.requestEmailVerification({ email: joinEmail.trim() });
      setJoinBusy(false);
      setJoinVerifyStep("code");
      setJoinVerifyNote(`Code sent — check ${joinEmail.trim()} for your 6-digit code. It expires in 15 minutes. If you don't see it, check your spam folder.`);
      setJoinVerifyCooldown(60);
    } catch (err) {
      setJoinBusy(false);
      setJoinFormError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check your connection and try again.",
      );
    }
  };

  const submitJoinVerifyCode = async (e: FormEvent) => {
    e.preventDefault();
    const code = joinVerifyCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setJoinVerifyError("Enter the 6-digit code from your email.");
      return;
    }
    setJoinVerifyError("");
    setJoinVerifyNote("");
    setJoinVerifyBusy(true);
    try {
      await api.verifyEmailCode({ email: joinEmail.trim(), code });
      const account = await api.joinWithInvite({
        code: joinCode.trim().toUpperCase(),
        name: joinName.trim(),
        email: joinEmail.trim(),
        password: joinPassword,
      });
      setJoinVerifyBusy(false);
      enterHubAfterCreation({ id: account.id, name: account.name, email: account.email, role: account.role, isKid: account.isKid, sessionToken: account.sessionToken });
    } catch (err) {
      setJoinVerifyBusy(false);
      setJoinVerifyError(
        err instanceof Error && err.message
          ? err.message
          : "That didn't work. Check the code and try again.",
      );
    }
  };

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-md flex-col px-4 pt-safe pb-10">
      <div className="flex items-center gap-3 py-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--accent)] text-white">
          <Home size={22} />
        </span>
        <span className="text-lg font-black">Helpful Hub</span>
        <button
          type="button"
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={onToggleTheme}
          className="ml-auto grid h-10 w-10 place-items-center rounded-xl bg-[var(--surface-2)]"
        >
          {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
        </button>
      </div>

      <div className="mt-2 overflow-hidden rounded-3xl border border-[var(--border)]">
        <img
          src={signinPhoto.src}
          alt={signinPhoto.alt}
          className="h-44 w-full object-cover sm:h-56"
        />
      </div>

      <section className="mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        {pendingAccount ? (
          <>
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--accent)]/15" aria-hidden="true">
              <Fingerprint size={26} className="text-[var(--accent)]" />
            </span>
            <h1 className="mt-3 text-2xl font-black">Want to sign in with your fingerprint next time?</h1>
            <p className="mt-1 font-semibold text-[var(--dim)]">
              Set it up now and your fingerprint or face signs you in on this device — no password
              to type. Your password still works too.
            </p>
            {offerError ? <p className="mt-3 text-sm font-bold text-red-400" role="alert">{offerError}</p> : null}
            <button
              type="button"
              onClick={() => void setUpFingerprintNow()}
              disabled={offerBusy}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-60"
            >
              <Fingerprint size={18} /> {offerBusy ? "Waiting for your fingerprint…" : "Set up fingerprint"}
            </button>
            <button
              type="button"
              onClick={skipFingerprintOffer}
              disabled={offerBusy}
              className="mt-3 w-full rounded-xl border border-[var(--border)] px-4 py-3 font-black disabled:opacity-60"
            >
              {offerError ? "Continue to your hub" : "Not now"}
            </button>
            <p className="mt-4 text-center text-sm font-semibold text-[var(--dim)]">
              You can add it later in Settings → Fingerprint sign-in.
            </p>
          </>
        ) : view === "reset" ? (
          <>
            <h1 className="text-2xl font-black">Reset your password</h1>
            {resetStep === "email" ? (
              <>
                <p className="mt-1 font-semibold text-[var(--dim)]">
                  Enter the email you sign in with and we&apos;ll send you a 6-digit code.
                </p>
                <form onSubmit={submitReset} className="mt-5 flex flex-col gap-4" noValidate>
                  <div>
                    <label htmlFor="reset-email" className={labelCls}>Email</label>
                    <input
                      {...FIELDS.requestPasswordReset.email}
                      id="reset-email"
                      type="email"
                      autoComplete="email"
                      inputMode="email"
                      placeholder="you@example.com"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      className={inputCls}
                    />
                    {resetError ? <p className={errCls}>{resetError}</p> : null}
                  </div>
                  <button
                    type="submit"
                    disabled={resetBusy}
                    className="rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-70"
                  >
                    {resetBusy ? "Sending…" : "Send code"}
                  </button>
                </form>
              </>
            ) : resetStep === "code" ? (
              <>
                <p className="mt-1 font-semibold text-[var(--dim)]">
                  We sent a 6-digit code to {resetEmail.trim()}. Enter it below with your new password.
                </p>
                {resetNote ? (
                  <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 font-bold" role="status">{resetNote}</p>
                ) : null}
                <form onSubmit={submitResetCode} className="mt-5 flex flex-col gap-4" noValidate>
                  <div>
                    <label htmlFor="reset-code" className={labelCls}>6-digit code</label>
                    <input
                      {...FIELDS.resetPassword.code}
                      id="reset-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="reset-new-password" className={labelCls}>New password</label>
                    <div className="relative">
                      <input
                        {...FIELDS.resetPassword.newPassword}
                        id="reset-new-password"
                        type={resetShowPw ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        className={`${inputCls} pr-12`}
                      />
                      <button
                        type="button"
                        aria-label={resetShowPw ? "Hide new password" : "Show new password"}
                        onClick={() => setResetShowPw((s) => !s)}
                        className="absolute top-1/2 right-2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[var(--dim)]"
                      >
                        {resetShowPw ? <EyeOff size={19} /> : <Eye size={19} />}
                      </button>
                    </div>
                    {resetNewPassword.length > 0 && resetNewPassword.length < 8 ? (
                      <p className={errCls}>Your new password needs at least 8 characters.</p>
                    ) : null}
                  </div>
                  {resetError ? <p className={errCls}>{resetError}</p> : null}
                  <button
                    type="submit"
                    disabled={resetBusy}
                    className="rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-70"
                  >
                    {resetBusy ? "Resetting…" : "Reset password"}
                  </button>
                </form>
                <p className="mt-4 text-center text-sm font-semibold text-[var(--dim)]">
                  Didn&apos;t get the code?{" "}
                  <button
                    type="button"
                    onClick={() => void sendResetCode()}
                    disabled={resetBusy || resendCooldown > 0}
                    className="font-black text-[var(--accent)] disabled:opacity-50"
                  >
                    {resendCooldown > 0 ? `Resend code (${resendCooldown}s)` : "Resend code"}
                  </button>
                </p>
                <p className="mt-2 text-center">
                  <button
                    type="button"
                    onClick={() => { setResetStep("email"); setResetError(""); setResetNote(""); }}
                    className="font-black text-[var(--accent)]"
                  >
                    Use a different email
                  </button>
                </p>
              </>
            ) : (
              <>
                <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 font-bold" role="status">
                  Password reset — sign in with your new password.
                </p>
                <button
                  type="button"
                  onClick={() => { setEmail(resetEmail); setView("auth"); resetResetState(); }}
                  className="mt-5 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white"
                >
                  Back to sign in
                </button>
              </>
            )}
            {resetStep !== "done" ? (
              <p className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => { setView("auth"); resetResetState(); }}
                  className="font-black text-[var(--accent)]"
                >
                  ← Back to sign in
                </button>
              </p>
            ) : null}
          </>
        ) : view === "join" ? (
          <>
            <h1 className="text-2xl font-black">Join your hub</h1>
            <p className="mt-1 font-semibold text-[var(--dim)]">
              Someone invited you to their Helpful Hub. Enter the invite code they shared, then
              create your own login — you&apos;ll join their hub and see the same shared hub they do.
            </p>

            <form onSubmit={checkJoinCode} className="mt-5 flex gap-2" noValidate>
              <div className="min-w-0 flex-1">
                <label htmlFor="join-code" className={labelCls}>Invite code</label>
                <input
                  {...FIELDS.joinWithInvite.code}
                  id="join-code"
                  type="text"
                  autoCapitalize="characters"
                  autoComplete="off"
                  placeholder="HUB-K7M2QX"
                  value={joinCode}
                  onChange={(e) => { setJoinCode(e.target.value.toUpperCase()); setJoinCheck(null); resetJoinVerifyState(); }}
                  className={`${inputCls} font-black tracking-widest uppercase`}
                />
              </div>
              <button
                type="submit"
                disabled={joinChecking}
                className="mt-6 shrink-0 rounded-xl bg-[var(--surface-3)] px-4 font-black disabled:opacity-60"
              >
                {joinChecking ? "Checking…" : "Check code"}
              </button>
            </form>

            {joinCheck ? (
              <p
                className={`mt-3 rounded-xl px-3 py-2.5 font-bold ${joinCheck.valid ? "bg-teal-500/15 text-teal-300" : "bg-red-500/10 text-red-300"}`}
                role="status"
              >
                {joinCheck.householdName && joinCheck.valid
                  ? `${joinCheck.message} Household: ${joinCheck.householdName}.`
                  : joinCheck.message}
              </p>
            ) : null}

            {joinCheck?.valid ? (
              joinVerifyStep === "code" ? (
                <>
                  <p className="mt-1 font-semibold text-[var(--dim)]">
                    We sent a 6-digit code to {joinEmail.trim()}. Enter it below to verify your email and join the hub.
                  </p>
                  {joinVerifyNote ? (
                    <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 font-bold" role="status">{joinVerifyNote}</p>
                  ) : null}
                  <form onSubmit={submitJoinVerifyCode} className="mt-5 flex flex-col gap-4" noValidate>
                    <div>
                      <label htmlFor="join-verify-code" className={labelCls}>6-digit code</label>
                      <input
                        {...FIELDS.verifyEmailCode.code}
                        id="join-verify-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder="123456"
                        value={joinVerifyCode}
                        onChange={(e) => setJoinVerifyCode(e.target.value.replace(/\D/g, ""))}
                        className={inputCls}
                      />
                    </div>
                    {joinVerifyError ? <p className={errCls}>{joinVerifyError}</p> : null}
                    <button
                      type="submit"
                      disabled={joinVerifyBusy}
                      className="rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-70"
                    >
                      {joinVerifyBusy ? "Verifying…" : "Verify & join the hub"}
                    </button>
                  </form>
                  <p className="mt-4 text-center text-sm font-semibold text-[var(--dim)]">
                    Didn&apos;t get the code?{" "}
                    <button
                      type="button"
                      onClick={() => void sendJoinVerifyCode()}
                      disabled={joinVerifyBusy || joinVerifyCooldown > 0}
                      className="font-black text-[var(--accent)] disabled:opacity-50"
                    >
                      {joinVerifyCooldown > 0 ? `Resend code (${joinVerifyCooldown}s)` : "Resend code"}
                    </button>
                  </p>
                  <p className="mt-2 text-center">
                    <button
                      type="button"
                      onClick={() => { resetJoinVerifyState(); }}
                      className="font-black text-[var(--accent)]"
                    >
                      Use a different email
                    </button>
                  </p>
                </>
              ) : (
              <form onSubmit={submitJoin} className="mt-5 flex flex-col gap-4" noValidate>
                <div>
                  <label htmlFor="join-name" className={labelCls}>Your name</label>
                  <input
                    {...FIELDS.joinWithInvite.name}
                    id="join-name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. John Smith"
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    className={inputCls}
                  />
                  {joinErrors.name ? <p className={errCls}>{joinErrors.name}</p> : null}
                </div>
                <div>
                  <label htmlFor="join-email" className={labelCls}>Your email — this is your login</label>
                  <input
                    {...FIELDS.joinWithInvite.email}
                    id="join-email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="you@example.com"
                    value={joinEmail}
                    onChange={(e) => setJoinEmail(e.target.value)}
                    className={inputCls}
                  />
                  {joinErrors.email ? <p className={errCls}>{joinErrors.email}</p> : null}
                </div>
                <div>
                  <label htmlFor="join-password" className={labelCls}>Create a password</label>
                  <div className="relative">
                    <input
                      {...FIELDS.joinWithInvite.password}
                      id="join-password"
                      type={joinShowPw ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
                      className={`${inputCls} pr-12`}
                    />
                    <button
                      type="button"
                      aria-label={joinShowPw ? "Hide password" : "Show password"}
                      onClick={() => setJoinShowPw((s) => !s)}
                      className="absolute top-1/2 right-2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[var(--dim)]"
                    >
                      {joinShowPw ? <EyeOff size={19} /> : <Eye size={19} />}
                    </button>
                  </div>
                  {joinPassword.length > 0 ? (
                    <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                      {joinPassword.length < 8
                        ? "Use at least 8 characters."
                        : `Password strength: ${STRENGTH_LABELS[joinStrength] ?? "Okay"}`}
                    </p>
                  ) : null}
                  {joinErrors.password ? <p className={errCls}>{joinErrors.password}</p> : null}
                </div>
                {joinFormError ? <p className="text-sm font-bold text-red-400" role="alert">{joinFormError}</p> : null}
                <button
                  type="submit"
                  disabled={joinBusy}
                  className="rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-70"
                >
                  {joinBusy ? "Joining…" : "Create my login & join the hub"}
                </button>
              </form>
              )
            ) : null}

            <p className="mt-5 text-center font-semibold text-[var(--dim)]">
              Once you&apos;re in, you can invite the next person — that&apos;s how the hub
              grows, one invite at a time.
            </p>

            <p className="mt-5 text-center">
              <button
                type="button"
                onClick={() => setView("auth")}
                className="font-black text-[var(--accent)]"
              >
                ← Back to sign in
              </button>
            </p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-black">{creating ? "Create your account" : "Welcome home"}</h1>
            <p className="mt-1 font-black text-[var(--accent)]">Your life in one place</p>
            <p className="mt-1 font-semibold text-[var(--dim)]">
              {creating
                ? "Create your own login and start a brand-new hub for your household — your bills, calendar, lists, and everything else start empty. We'll email you a 6-digit code to verify your address. If someone already invited you to their hub, join with an invite code instead."
                : "Sign in with your own login to open your hub. Everyone in your household signs in with their own email and password, and you all see the same saved hub."}
            </p>
            {!creating ? (
              <p className="mt-2 font-semibold text-[var(--dim)]">
                Bills, calendar, chores, meals, lists, budget, and family. Everything your household runs on, together in one hub.
              </p>
            ) : null}

            <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1" role="tablist" aria-label="Sign in or create account">
              <button
                type="button"
                role="tab"
                aria-selected={!creating}
                onClick={() => switchMode("signin")}
                className={`rounded-lg px-3 py-2 font-black ${!creating ? "bg-[var(--surface)] shadow" : "text-[var(--dim)]"}`}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={creating}
                onClick={() => switchMode("create")}
                className={`rounded-lg px-3 py-2 font-black ${creating ? "bg-[var(--surface)] shadow" : "text-[var(--dim)]"}`}
              >
                Create account
              </button>
            </div>

                        <div ref={googleBtnRef} className="mt-4 flex min-h-[44px] w-full justify-center" />

            {!creating && passkeySupported ? (
              <button
                type="button"
                onClick={() => void signInWithPasskey()}
                disabled={passkeyBusy}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-4 py-3 font-black disabled:opacity-60"
              >
                <Fingerprint size={18} className="text-[var(--accent)]" /> {passkeyBusy ? "Waiting for your fingerprint…" : "Sign in with fingerprint"}
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setView("join")}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-4 py-3 font-black"
            >
              <Ticket size={18} className="text-[var(--accent)]" /> Have an invite code? Join your hub
            </button>

            <div className="my-4 flex items-center gap-3 text-sm font-bold text-[var(--dim)]" aria-hidden="true">
              <span className="h-px flex-1 bg-[var(--border)]" />
              or with email
              <span className="h-px flex-1 bg-[var(--border)]" />
            </div>

            {creating && verifyStep === "code" ? (
              <>
                <p className="mt-1 font-semibold text-[var(--dim)]">
                  We sent a 6-digit code to {email.trim()}. Enter it below to verify your email and create your account.
                </p>
                {verifyNote ? (
                  <p className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2.5 font-bold" role="status">{verifyNote}</p>
                ) : null}
                <form onSubmit={submitVerifyCode} className="mt-5 flex flex-col gap-4" noValidate>
                  <div>
                    <label htmlFor="verify-code" className={labelCls}>6-digit code</label>
                    <input
                      {...FIELDS.verifyEmailCode.code}
                      id="verify-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="123456"
                      value={verifyCode}
                      onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ""))}
                      className={inputCls}
                    />
                  </div>
                  {verifyError ? <p className={errCls}>{verifyError}</p> : null}
                  <button
                    type="submit"
                    disabled={verifyBusy}
                    className="rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-70"
                  >
                    {verifyBusy ? "Verifying…" : "Verify & create my account"}
                  </button>
                </form>
                <p className="mt-4 text-center text-sm font-semibold text-[var(--dim)]">
                  Didn&apos;t get the code?{" "}
                  <button
                    type="button"
                    onClick={() => void sendVerifyCode()}
                    disabled={verifyBusy || verifyCooldown > 0}
                    className="font-black text-[var(--accent)] disabled:opacity-50"
                  >
                    {verifyCooldown > 0 ? `Resend code (${verifyCooldown}s)` : "Resend code"}
                  </button>
                </p>
                <p className="mt-2 text-center">
                  <button
                    type="button"
                    onClick={() => { resetVerifyState(); }}
                    className="font-black text-[var(--accent)]"
                  >
                    Use a different email
                  </button>
                </p>
              </>
            ) : (
            <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
              {creating ? (
                <div>
                  <label htmlFor="signin-name" className={labelCls}>Your name</label>
                  <input
                    {...FIELDS.registerAccount.name}
                    id="signin-name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. John Smith"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputCls}
                  />
                  {errors.name ? <p className={errCls}>{errors.name}</p> : null}
                </div>
              ) : null}

              <div>
                <label htmlFor="signin-email" className={labelCls}>Email</label>
                <input
                  {...FIELDS.registerAccount.email}
                  id="signin-email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={inputCls}
                />
                {errors.email ? <p className={errCls}>{errors.email}</p> : null}
              </div>

              <div>
                <label htmlFor="signin-password" className={labelCls}>Password</label>
                <div className="relative">
                  <input
                    {...FIELDS.registerAccount.password}
                    id="signin-password"
                    type={showPw ? "text" : "password"}
                    autoComplete={creating ? "new-password" : "current-password"}
                    placeholder={creating ? "At least 8 characters" : "Your password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`${inputCls} pr-12`}
                  />
                  <button
                    type="button"
                    aria-label={showPw ? "Hide password" : "Show password"}
                    onClick={() => setShowPw((s) => !s)}
                    className="absolute top-1/2 right-2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-[var(--dim)]"
                  >
                    {showPw ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </div>
                {creating && password.length > 0 ? (
                  <div className="mt-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-3)]" aria-hidden="true">
                      <div
                        className={`h-full rounded-full ${strength >= 3 ? "bg-teal-500" : strength >= 2 ? "bg-amber-500" : "bg-red-500"}`}
                        style={{ width: `${strengthPct}%` }}
                      />
                    </div>
                    <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                      {password.length < 8
                        ? "Use at least 8 characters."
                        : `Password strength: ${STRENGTH_LABELS[strength] ?? "Okay"}`}
                    </p>
                  </div>
                ) : null}
                {errors.password ? <p className={errCls}>{errors.password}</p> : null}
              </div>

              {!creating ? (
                <p className="text-right">
                  <button
                    type="button"
                    onClick={() => { setResetEmail(email); resetResetState(); setView("reset"); }}
                    className="font-black text-[var(--accent)]"
                  >
                    Forgot password?
                  </button>
                </p>
              ) : null}

              {formError ? <p className="text-sm font-bold text-red-400" role="alert">{formError}</p> : null}

              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-[var(--accent)] px-4 py-3 font-black text-white disabled:opacity-70"
              >
                {busy ? (creating ? "Creating account…" : "Signing in…") : creating ? "Create account" : "Sign in"}
              </button>
            </form>
            )}

            <p className="mt-5 text-center text-sm font-semibold text-[var(--dim)]">
              Each person signs in with their own account, kept on the Helpful Hub server — and the
              hub itself (bills, calendar, lists, all of it) is shared, so it&apos;s still here for
              everyone when you come back.
            </p>
            <p className="mt-3 text-center text-sm font-semibold">
              <a href="/about" target="_blank" rel="noreferrer" className="font-black text-[var(--accent)]">About Helpful Hub</a>
              <span className="mx-2 text-[var(--dim)]">·</span>
              <a href="/privacy" target="_blank" rel="noreferrer" className="font-black text-[var(--accent)]">Privacy Policy</a>
              <span className="mx-2 text-[var(--dim)]">·</span>
              <a href="/terms" target="_blank" rel="noreferrer" className="font-black text-[var(--accent)]">Terms</a>
            </p>
          </>
        )}
      </section>

      
    </div>
  );
}
