// Add to Home Screen — install prompt state for the web app only.
//
// The popup and the Settings entry both use this hook. It only ever
// applies when Helpful Hub is open in a browser: if the app is already
// installed (standalone display mode) everything stays hidden.
//
// Android/Chrome (and other browsers that fire beforeinstallprompt):
// the browser hands us a deferred prompt we can trigger from a button.
// iOS Safari never fires that event, so there the user gets the short
// manual steps instead (Share, then Add to Home Screen).
//
// Dismissing (or installing) is remembered in localStorage, so the
// popup never nags. The Settings entry does not depend on that flag,
// so it stays available even after the popup was dismissed.

import { useCallback, useEffect, useMemo, useState } from "react";

export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISSED_KEY = "hearth-install-dismissed";

function isStandalone(): boolean {
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
    // iOS Safari reports standalone on the navigator when launched
    // from the home screen.
    return (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

function isIOSDevice(): boolean {
  try {
    const ua = window.navigator.userAgent;
    if (/iphone|ipad|ipod/i.test(ua)) return true;
    // iPadOS 13+ reports itself as a Mac; touch points give it away.
    return window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1;
  } catch {
    return false;
  }
}

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function markDismissed(): void {
  try {
    localStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    /* storage unavailable — the popup just won't remember */
  }
}

export function useInstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(() => isStandalone());
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissed());
  const isIOS = useMemo(() => isIOSDevice(), []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      // Hold the prompt so our own button can trigger it later.
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      markDismissed();
    };
    const onDisplayModeChange = () => {
      if (isStandalone()) setInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener("change", onDisplayModeChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      mq.removeEventListener("change", onDisplayModeChange);
    };
  }, []);

  // True once the browser has handed us a prompt we can trigger.
  const canPrompt = deferred != null;

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferred) return false;
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      setDeferred(null);
      if (choice.outcome === "accepted") {
        setInstalled(true);
        markDismissed();
        return true;
      }
      // Turned down in the browser's own prompt — remember that too,
      // so we don't nag with our popup again.
      markDismissed();
      setDismissed(true);
      return false;
    } catch {
      return false;
    }
  }, [deferred]);

  const dismiss = useCallback(() => {
    markDismissed();
    setDismissed(true);
  }, []);

  return { installed, isIOS, canPrompt, dismissed, promptInstall, dismiss };
}

export type InstallPromptState = ReturnType<typeof useInstallPrompt>;
