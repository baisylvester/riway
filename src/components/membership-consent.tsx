"use client";

import type { MembershipQualification } from "@/lib/membership";
import { useUi } from "./locale-provider";

export function MembershipConsentFields({
  qualification,
  sample = false,
}: {
  qualification: MembershipQualification;
  sample?: boolean;
}) {
  const t = useUi();
  return (
    <fieldset className="stack">
      <legend>{t(sample ? "membershipSample" : "membershipEnrolment")}</legend>
      <p>
        {t(
          qualification.minimumQuantity === 1
            ? "membershipQualificationOne"
            : "membershipQualification",
          {
            package: qualification.packageName,
            tier: qualification.tierName,
            count: qualification.minimumQuantity,
          },
        )}
      </p>
      <p className="small muted">
        {t(sample ? "membershipDemoNote" : "membershipQualificationNote")}
      </p>
      <details>
        <summary>
          {t("membershipTerms", { version: qualification.termsVersion })}
        </summary>
        <p className="small" style={{ whiteSpace: "pre-wrap" }}>
          {qualification.termsText}
        </p>
      </details>
      <details>
        <summary>
          {t("membershipConduct", { version: qualification.codeVersion })}
        </summary>
        <p className="small" style={{ whiteSpace: "pre-wrap" }}>
          {qualification.codeText}
        </p>
      </details>
      <label className="checkbox">
        <input type="checkbox" name="membershipConsent" required />
        <span>
          {t(sample ? "membershipAcceptSample" : "membershipAccept", {
            terms: qualification.termsVersion,
            conduct: qualification.codeVersion,
          })}
        </span>
      </label>
    </fieldset>
  );
}
