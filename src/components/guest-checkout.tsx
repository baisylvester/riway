"use client";
import { useState, useEffect, type FormEvent } from "react";
import Link from "@/components/localized-link";
import { browserDb } from "@/lib/supabase/browser";
import { authErrorMessage } from "@/lib/auth-feedback";
import { UiLinks, useLocale, useUi } from "./locale-provider";
import { localizedHref } from "@/lib/locales";
export function GuestCheckout() {
  const { locale } = useLocale();
  const t = useUi();
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    setReady(true);
  }, []);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const { error } = await browserDb().auth.signInWithOtp({
        email: email.trim(),
        options: {
          shouldCreateUser: true,
          emailRedirectTo:
            location.origin +
            "/auth/callback?next=" +
            encodeURIComponent(localizedHref("/checkout", locale)),
        },
      });
      if (error) throw error;
      setMessage(t("guestLinkSent"));
    } catch (error) {
      setMessage(authErrorMessage(error, "guest", locale));
    } finally {
      setBusy(false);
    }
  }
  async function verify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await browserDb().auth.verifyOtp({
        email: email.trim(),
        token: token.trim(),
        type: "email",
      });
      if (error) throw error;
      if (!data.user?.email_confirmed_at || !data.session)
        throw new Error("Unverified");
      window.location.replace(localizedHref("/checkout", locale));
    } catch {
      setMessage(t("guestCodeError"));
      setBusy(false);
    }
  }
  return (
    <section className="panel stack">
      <h2>{t("guestTitle")}</h2>
      <p>{t("guestIntro")}</p>
      <form onSubmit={send} className="stack" aria-busy={busy}>
        <label>
          {t("authEmail")}
          <input
            type="email"
            name="guest-email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setToken("");
            }}
            autoComplete="email"
            maxLength={254}
            required
          />
        </label>
        <label className="check">
          <input type="checkbox" required />
          <span>
            <UiLinks
              id="guestPrivacy"
              links={{
                privacy: (
                  <Link href="/legal/privacy">{t("authPrivacyLink")}</Link>
                ),
              }}
            />
          </span>
        </label>
        <button className="button" disabled={!ready || busy}>
          {t("guestSend")}
        </button>
      </form>
      <details>
        <summary>{t("guestUseCode")}</summary>
        <form onSubmit={verify} className="stack">
          <label>
            {t("guestCode")}
            <input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              name="guest-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6,10}"
              required
              minLength={6}
              maxLength={10}
            />
          </label>
          <button
            className="button button-outline"
            disabled={!ready || busy || !email}
          >
            {t("guestVerify")}
          </button>
        </form>
      </details>
      <p role="status">{message}</p>
      <Link href="/auth/login">{t("guestSignInWithPassword")}</Link>
    </section>
  );
}
