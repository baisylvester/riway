import { AuthPanel } from "@/components/auth-panel";
import { Ui } from "@/components/locale-provider";
import { currentMarket, session } from "@/lib/data";
import { localizedHref, replenishmentSignInTarget } from "@/lib/locales";
import { currentLocale, localizedTitle } from "@/lib/locale-server";
import { redirect } from "next/navigation";
export const generateMetadata = () => localizedTitle("Sign in", "authSignIn");
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string | string[] }>;
}) {
  const { user } = await session();
  const params = await searchParams;
  const target =
    typeof params.next === "string"
      ? replenishmentSignInTarget(params.next, await currentMarket())
      : undefined;
  if (user)
    redirect(target ?? localizedHref("/account", await currentLocale()));
  return (
    <section className="auth-container">
      <span className="eyebrow">
        <Ui id="authEyebrow" />
      </span>
      <h1>
        <Ui id="authWelcome" />
      </h1>
      <p className="muted">
        <Ui id="authWelcomeText" />
      </p>
      {params.error === "confirmation" && (
        <p className="notice" role="alert">
          <Ui id="authConfirmationError" />
        </p>
      )}
      <AuthPanel signInTarget={target} />
    </section>
  );
}
