import Link from "@/components/localized-link";
import { redirect } from "next/navigation";
import { session } from "@/lib/data";
import { SignOut } from "@/components/auth-form";
import { ClerkSignOut } from "@/components/provider-auth";
import { authProvider } from "@/lib/auth-config";
import { PendingReferral } from "@/components/referral";
import { Ui } from "@/components/locale-provider";
import { currentLocale } from "@/lib/locale-server";
import { localizedHref } from "@/lib/locales";
import { ui, type UiKey } from "@/lib/ui-dictionaries";

const accountLinks = {
  "/account": "accountOverview",
  "/account/membership": "accountMembership",
  "/account/orders": "accountOrders",
  "/account/replenishment": "accountReplenishment",
  "/account/addresses": "accountAddresses",
  "/account/security": "accountSecurity",
  "/account/privacy": "privacy",
  "/account/consultations": "accountConsultations",
  "/account/assistant": "accountAssistant",
  "/account/preferences": "accountCommunications",
  "/operations": "accountManagement",
  "/distributor": "accountDistributor",
} satisfies Record<string, UiKey>;

export default async function AccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = await session();
  const locale = await currentLocale();
  if (!user) redirect(localizedHref("/auth/login", locale));
  return (
    <section className="section page-section">
      <div className="admin-actions">
        <div>
          <span className="eyebrow">
            <Ui id="accountEyebrow" />
          </span>
          <h1>
            <Ui id="accountTitle" />
          </h1>
        </div>
        {authProvider() === "clerk" ? <ClerkSignOut /> : <SignOut />}
      </div>
      <p className="small muted">{user.email}</p>
      <nav className="tab-links" aria-label={ui(locale, "accountNavigation")}>
        {Object.entries(accountLinks).map(([href, key]) =>
          // Microphone permissions are set on the loaded document.
          href === "/account/assistant" ? (
            <a href={localizedHref(href, locale)} key={href}>
              <Ui id={key} />
            </a>
          ) : (
            <Link href={href} key={href}>
              <Ui id={key} />
            </Link>
          ),
        )}
      </nav>
      <PendingReferral />
      {children}
    </section>
  );
}
