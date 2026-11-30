"use client";
import { useEffect, useId, useState, type FormEvent } from "react";
import Link from "@/components/localized-link";
import { browserDb } from "@/lib/supabase/browser";
import { authErrorMessage } from "@/lib/auth-feedback";
import { UiLinks, useLocale, useUi } from "./locale-provider";
import { localizedHref } from "@/lib/locales";
export function AuthForm({
  mode = "login",
  signInTarget,
}: {
  mode?: "login" | "register" | "reset" | "update";
  signInTarget?: string;
}) {
  const { locale } = useLocale();
  const t = useUi();
  const statusId = useId();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    const f = new FormData(e.currentTarget),
      email = String(f.get("email") ?? "").trim(),
      password = String(f.get("password") ?? "");
    let navigating = false;
    try {
      const client = browserDb();
      if (mode === "login") {
        const { error } = await client.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
        // Authentication changes the cookie boundary. A document navigation
        // cannot reuse a signed-out redirect cached by Next route prefetching.
        navigating = true;
        setMessage(t("authSignedIn"));
        window.location.replace(
          signInTarget ?? localizedHref("/account", locale),
        );
      }
      if (mode === "register") {
        const { error } = await client.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo:
              location.origin +
              "/auth/callback" +
              (locale === "en"
                ? ""
                : `?next=${encodeURIComponent(localizedHref("/account", locale))}`),
          },
        });
        if (error) throw error;
        setMessage(t("authVerifyRegistration"));
      }
      if (mode === "reset") {
        const { error } = await client.auth.resetPasswordForEmail(email, {
          redirectTo:
            location.origin +
            "/auth/callback?next=" +
            encodeURIComponent(localizedHref("/auth/update-password", locale)),
        });
        if (error) throw error;
        setMessage(t("authResetSent"));
      }
      if (mode === "update") {
        const { error } = await client.auth.updateUser({ password });
        if (error) throw error;
        navigating = true;
        window.location.replace(localizedHref("/account", locale));
      }
    } catch (error) {
      navigating = false;
      setMessage(authErrorMessage(error, mode, locale));
    } finally {
      if (!navigating) setBusy(false);
    }
  }
  return (
    <form
      method="post"
      aria-describedby={message ? statusId : undefined}
      aria-busy={busy}
      className="stack"
      onSubmit={submit}
    >
      {mode !== "update" && (
        <label>
          {t("authEmail")}
          <input
            aria-describedby={message ? statusId : undefined}
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
          />
        </label>
      )}
      {mode !== "reset" && (
        <label>
          {t("authPassword")}
          <input
            aria-describedby={message ? statusId : undefined}
            name="password"
            type="password"
            minLength={mode === "login" ? undefined : 12}
            maxLength={mode === "login" ? undefined : 128}
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
            required
          />
        </label>
      )}
      {mode === "register" && (
        <label className="checkbox">
          <input type="checkbox" required />
          <span>
            <UiLinks
              id="authPrivacyRegister"
              links={{
                privacy: (
                  <Link href="/legal/privacy">{t("authPrivacyLink")}</Link>
                ),
              }}
            />
          </span>
        </label>
      )}
      <button className="button" disabled={!ready || busy}>
        {!ready
          ? t("authLoading")
          : busy
            ? t("authWait")
            : t(
                (
                  {
                    login: "authSignIn",
                    register: "authCreate",
                    reset: "authSendReset",
                    update: "authUpdate",
                  } as const
                )[mode],
              )}
      </button>
      {message && (
        <p id={statusId} className="notice" role="status">
          {message}
        </p>
      )}
      {mode === "login" && (
        <>
          <Link className="return-link" href="/auth/reset">
            {t("authForgot")}
          </Link>
          <p className="small">
            {t("authNewHere")}{" "}
            <Link className="return-link" href="/auth/register">
              {t("authCreateLink")}
            </Link>
          </p>
        </>
      )}
      {mode !== "login" && (
        <Link className="return-link" href="/auth/login">
          {t("authReturn")}
        </Link>
      )}
    </form>
  );
}
export function SignOut() {
  const { locale } = useLocale();
  const t = useUi();
  return (
    <button
      className="button button-outline"
      onClick={async () => {
        const { error } = await browserDb().auth.signOut();
        if (!error) window.location.replace(localizedHref("/", locale));
      }}
    >
      {t("authSignOut")}
    </button>
  );
}
