"use client";

import { bonusItemsSchema } from "@/lib/bonus-campaigns";
import { useUi } from "./locale-provider";
export function BonusItems({ items }: { items: unknown }) {
  const t = useUi();
  const parsed = bonusItemsSchema.safeParse(items);
  if (!parsed.success || !parsed.data.length) return null;
  return (
    <aside className="notice" aria-label={t("checkoutBonus")}>
      <h3>{t("checkoutBonus")}</h3>
      {parsed.data.map((b) => (
        <div key={b.campaignId}>
          <p>
            <strong>
              {b.name} × {b.quantity}
            </strong>{" "}
            · {t("checkoutBonusFree")}
          </p>
          <p>{b.campaignName}</p>
          <p className="content-body">{b.returnTerms}</p>
        </div>
      ))}
    </aside>
  );
}
