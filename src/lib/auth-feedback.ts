import type { Locale } from "./locales";
import { ui } from "./ui-dictionaries";

function authErrorKey(error: unknown, mode: string) {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
  if (code === "email_not_confirmed") return "authUnconfirmed";
  if (
    code === "over_request_rate_limit" ||
    code === "over_email_send_rate_limit"
  )
    return "authRateLimit";
  if (error instanceof TypeError || code === "request_timeout")
    return "authUnreachable";
  return mode === "login" ? "authInvalid" : "authFailed";
}

export function authErrorMessage(
  error: unknown,
  mode: string,
  locale: Locale = "en",
) {
  return ui(locale, authErrorKey(error, mode));
}
