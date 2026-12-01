import { currentLocale } from "@/lib/locale-server";
import { notFound } from "next/navigation";
import { analyticsConfig } from "@/lib/consent";
import { currentMarket } from "@/lib/data";
import { bodyBlocks, cmsSections } from "@/lib/cms-pages";

// Describe the optional measurement enabled for this build.
const measurement = analyticsConfig({
  NEXT_PUBLIC_GA4_MEASUREMENT_ID: process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID,
  NEXT_PUBLIC_META_PIXEL_ID: process.env.NEXT_PUBLIC_META_PIXEL_ID,
  NEXT_PUBLIC_MAGAZINE_ANALYTICS: process.env.NEXT_PUBLIC_MAGAZINE_ANALYTICS,
});
const magazineDisclosure = measurement.magazine
  ? "If you allow analytics, we count visits through approved Magazine links by link and day. These totals contain no visitor identifiers. You can change your choice under Cookie settings."
  : "";
const tools = [
  measurement.ga4 && "Google Analytics (analytics)",
  measurement.pixel && "Meta Pixel (advertising measurement)",
].filter(Boolean);
const measurementText = tools.length
  ? {
      privacy: `With your permission we use ${tools.join(" and ")}. They stay off unless you allow them, and you can withdraw consent at any time under Cookie settings.`,
      cookies: `Optional ${tools.join(" and ")} cookies are set only if you allow them in the cookie choices. They are off by default, and you can change or withdraw consent at any time under Cookie settings in the footer; withdrawing removes their cookies from this site.`,
    }
  : {
      privacy:
        "Third-party analytics and advertising trackers have not been enabled.",
      cookies: "No analytics or advertising cookies are enabled.",
    };
const notices: Record<string, { title: string; paragraphs: string[] }> = {
  privacy: {
    title: "Privacy notice",
    paragraphs: [
      "This is a development platform. Use test information until RIWAY approves production data handling, retention, hosting locations and processor agreements.",
      "Account authentication is handled by Supabase Auth. Profile details, addresses, support requests and saved bags are stored in the designated RIWAY Supabase project. The current project region is Ireland (eu-west-1). No payment card details are collected.",
      `Marketing preferences are optional and may be changed in your account. MEASUREMENT_PRIVACY ${magazineDisclosure} Contact RIWAY through its official channels for privacy requests. Retention schedules, deletion workflows and the designated privacy contact must be approved before launch.`,
      "When you open a verified distributor introduction, this browser can remember that introduction for up to 30 days and link it when you sign in. A saved introduction does not replace an existing sponsor or establish membership, placement or commission rights. You can clear a saved introduction on the introduction page; a sponsor already linked to an account remains governed by RIWAY’s records.",
    ],
  },
  terms: {
    title: "Terms of use & sale",
    paragraphs: [
      "Development notice: no online purchases, payments or binding membership enrolments are available. Product prices, shipping rates, taxes and refund terms require RIWAY approval.",
      "A website account is separate from RIWAY membership. The member and compensation systems remain authoritative for sponsor relationships, membership status and commission calculations.",
      "Final market-specific Terms of Sale, consumer rights, dispute procedures and RIWAY policy changes are awaiting legal approval before commerce is enabled.",
    ],
  },
  cookies: {
    title: "Cookie notice",
    paragraphs: [
      "The platform uses necessary authentication cookies to maintain your signed-in session and a country-preference cookie to remember your selected market.",
      "Opening a verified distributor introduction uses a first-party functional cookie to remember the first valid saved introduction for up to 30 days. The server rechecks the distributor before linking it to your signed-in account. The cookie is removed after completion or when you choose Clear saved introduction. It is not an advertising cookie and does not replace an existing account sponsor.",
      `Your bag is stored in local browser storage and can be explicitly saved to your account. MEASUREMENT_COOKIES ${magazineDisclosure}`,
      "You may remove cookies and browser storage in your browser settings. Doing so may sign you out, reset your selected market, clear a pending introduction or remove an unsaved bag.",
    ],
  },
  conduct: {
    title: "Code of Conduct",
    paragraphs: [
      "RIWAY’s approved Code of Conduct remains authoritative. The existing official website prohibits distributor sales through online channels. This development platform does not supersede that policy.",
      "The revised policy and enrolment acceptance workflow must be approved by RIWAY before launch. Visit the current official RIWAY website for its published Code of Conduct.",
    ],
  },
  disclaimers: {
    title: "Product & income disclosures",
    paragraphs: [
      "No approved therapeutic claims. Read the label and consult a healthcare professional. Products are not offered for sale through this development platform.",
      "The project proposal records that Philippine FDA approval is pending. Product sales remain blocked until market-specific registration and approved labels are documented. This is a project restriction, not a newly verified regulatory determination.",
      "Income is not guaranteed. Individual results vary. No earnings forecast or compensation calculation is provided by this platform. Product claims and testimonials require RIWAY compliance approval before publication.",
    ],
  },
};
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const n = notices[(await params).slug];
  return n ? { title: n.title } : {};
}
export default async function Notice({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const slug = (await params).slug;
  const n = notices[slug];
  if (!n) notFound();
  // A compliance-published "legal-<slug>" CMS page replaces the development notice.
  const [approved] = await cmsSections(
    [`legal-${slug}`],
    await currentMarket(),
    await currentLocale(),
  );
  if (approved)
    return (
      <section
        className="section page-prose page-section"
        lang={approved.locale ?? "en"}
      >
        <span className="eyebrow">POLICIES &amp; CONDUCT</span>
        <h1>{approved.title}</h1>
        {bodyBlocks(approved.body).map((b, i) =>
          b.type === "heading" ? (
            <h2 key={i}>{b.text}</h2>
          ) : b.type === "list" ? (
            <ul key={i}>
              {b.items.map((item, j) => (
                <li key={j}>{item}</li>
              ))}
            </ul>
          ) : (
            <p key={i}>{b.text}</p>
          ),
        )}
      </section>
    );
  return (
    <section className="section page-prose page-section">
      <span className="eyebrow">DEVELOPMENT NOTICE · PENDING APPROVAL</span>
      <h1>{n.title}</h1>
      {n.paragraphs.map((p) => {
        const text = p
          .replace("MEASUREMENT_PRIVACY", measurementText.privacy)
          .replace("MEASUREMENT_COOKIES", measurementText.cookies);
        return <p key={text}>{text}</p>;
      })}
    </section>
  );
}
