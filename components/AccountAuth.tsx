"use client";

import Link from "next/link";
import Mark from "@/components/Mark";
import { useEffect, useState } from "react";
import AuthBackdrop, { GoogleMark } from "@/components/AuthBackdrop";
import { safeReturnPath } from "@/lib/returnPath";

type Mode = "login" | "signup";

/* Where to go once signed in.
 *
 * The OAuth consent screen sends people here when they are not signed in, and
 * dropping them on the account page afterwards would lose the authorisation
 * request they were in the middle of. safeReturnPath keeps it on this site. */
function nextPath(): string {
  if (typeof window === "undefined") return "";
  return safeReturnPath(new URLSearchParams(window.location.search).get("next") ?? "");
}

/* Where to come back to after a social-login round trip.
 *
 * The destination cannot travel with the request: the provider returns to the
 * login/signup path with tokens in the fragment and no original query string.
 * Remembering it in the tab keeps Google, X and Facebook behaviour identical
 * without relying on provider-specific redirect allow-list quirks. */
const RETURN_KEY = "tv:after-signin";

function rememberDestination() {
  const to = nextPath() || safeReturnPath(window.location.pathname + window.location.search);
  try { sessionStorage.setItem(RETURN_KEY, to); } catch { /* private mode */ }
}

function takeDestination(): string {
  const fromQuery = nextPath();
  if (fromQuery) return fromQuery;
  try {
    const stored = sessionStorage.getItem(RETURN_KEY) ?? "";
    sessionStorage.removeItem(RETURN_KEY);
    return safeReturnPath(stored);
  } catch { return ""; }
}

export default function AccountAuth({ mode }: { mode: Mode }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "complete">("idle");
  const [message, setMessage] = useState("");
  const [switchNext, setSwitchNext] = useState("");
  const [after, setAfter] = useState("");
  /* A Google round trip ends signed in; an email signup ends in an inbox.
   * The completion copy has to know which of the two just happened. */
  const [viaSocial, setViaSocial] = useState(false);

  useEffect(() => {
    setSwitchNext(nextPath());
  }, []);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const token = hash.get("access_token");
    const refresh = hash.get("refresh_token");
    if (!token) return;

    const controller = new AbortController();
    window.history.replaceState(null, "", window.location.pathname);
    setStatus("submitting");
    fetch("/api/desk/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: token, refresh_token: refresh ?? undefined }),
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) {
        setError((await response.json()).error ?? "Social sign-in could not be completed.");
        setStatus("idle");
        return;
      }
      const to = takeDestination();
      if (to && to !== window.location.pathname) { window.location.href = to; return; }
      setViaSocial(true);
      setMessage(mode === "signup" ? "Your Terraveler account is ready." : "You are signed in to Terraveler.");
      setStatus("complete");
    }).catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError("Social sign-in could not be completed.");
      setStatus("idle");
    });
    return () => controller.abort();
  }, [mode]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setShown(false); // a browser offers to save a password field, not a text one
    setStatus("submitting");

    const response = await fetch(mode === "signup" ? "/api/auth/signup" : "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      setError(body.error ?? "We could not complete your request.");
      setStatus("idle");
      return;
    }

    setPassword("");
    const to = nextPath();
    if (to && mode === "login") { window.location.href = to; return; }
    // An email signup ends in an inbox, not at the destination. Keep the
    // destination on the way back in, so the person does not have to find it again.
    setAfter(to);
    setMessage(body.message ?? (mode === "signup"
      ? "Check your inbox to confirm your email address."
      : "You are signed in to Terraveler."));
    setStatus("complete");
  }

  const isSignup = mode === "signup";
  const title = isSignup ? "Join the atlas" : "Welcome back";
  const description = isSignup
    ? "Create a Terraveler account to propose what the atlas should explore next, or to connect an agent that researches for you."
    : "Sign in to continue your journey through Terraveler.";

  return (
    <AuthBackdrop>
      <section className="auth-panel auth-account-panel" aria-labelledby="account-auth-title">
        <Link href="/" className="wordmark brand-lockup auth-wordmark"><Mark cut="small" />Terraveler</Link>
        <span className="auth-kicker">{isSignup ? "Your place in the atlas" : "Terraveler account"}</span>
        <h1 id="account-auth-title">{title}</h1>
        <p className="auth-intro">{description}</p>

        {status === "complete" ? (
          <div className="auth-complete" role="status">
            <strong>{message}</strong>
            <p>{isSignup && !viaSocial
              ? (after ? "Confirm your address, then sign in to carry on where you were headed." : "Confirm your address, then sign in. The Chartroom lists the work that is open.")
              : isSignup
                ? "You are signed in on this device. The Chartroom lists the work that is open."
                : "Your account is active on this device."}</p>
            {isSignup && viaSocial ? (
              <Link href="/contribute" className="auth-primary-link">Open the Chartroom</Link>
            ) : isSignup ? (
              <Link href={`/login?next=${encodeURIComponent(after || "/contribute")}`} className="auth-primary-link">Sign in and continue</Link>
            ) : (
              <Link href="/" className="auth-primary-link">Return to the atlas</Link>
            )}
          </div>
        ) : (
          <>
            <a
              href={`/api/desk/google?next=/${mode}`}
              className="auth-google-button"
              onClick={rememberDestination}
              aria-label={isSignup ? "Sign up with Google" : "Continue with Google"}
            >
              <GoogleMark />
              <span>{isSignup ? "Sign up with Google" : "Continue with Google"}</span>
            </a>
            {/* X and Facebook sign-in temporarily disabled at the operator's
                request — the OAuth entrypoints (app/api/desk/twitter,
                app/api/desk/facebook) aren't completing correctly. Backend
                routes are left in place; re-enable these two links once
                that's fixed. */}
            <div className="auth-divider"><span>or continue with email</span></div>
            <form onSubmit={submit} className="auth-form">
              <label>
                <span>Email address</span>
                <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" required />
              </label>
              <div className="auth-field">
                <label htmlFor="auth-password">Password</label>
                <span className="auth-password">
                  <input id="auth-password" value={password} onChange={(event) => setPassword(event.target.value)} type={shown ? "text" : "password"} autoComplete={isSignup ? "new-password" : "current-password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} required minLength={isSignup ? 8 : undefined} />
                  <button type="button" className="auth-reveal" aria-controls="auth-password" aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>
                    {shown ? "Hide" : "Show"}
                  </button>
                </span>
              </div>
              <button type="submit" className="auth-submit" disabled={status === "submitting"}>
                {status === "submitting" ? "One moment..." : isSignup ? "Create account" : "Sign in"}
              </button>
            </form>
            {error && <p className="auth-error" role="alert">{error}</p>}
          </>
        )}

        <p className="auth-switch">
          {isSignup ? "Already have an account?" : "New to Terraveler?"}{" "}
          <Link
            href={
              (isSignup ? "/login" : "/signup") +
              (switchNext ? `?next=${encodeURIComponent(switchNext)}` : "")
            }
          >
            {isSignup ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </section>
    </AuthBackdrop>
  );
}
