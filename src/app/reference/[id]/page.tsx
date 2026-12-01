import { notFound } from "next/navigation";
import { z } from "zod";
import { currentMarket } from "@/lib/data";
import { db } from "@/lib/supabase/server";
import { currentLocale } from "@/lib/locale-server";
import { isLive } from "@/lib/content-schedule";
export const metadata = {
  title: "Approved product reference",
  robots: { index: false, follow: false },
};
export default async function Reference({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [market, locale, client] = await Promise.all([
    currentMarket(),
    currentLocale(),
    db(),
  ]);
  const { data: source, error } = await client
    .from("content_entries")
    .select(
      "id,slug,title,body,market,locale,approved_at,publish_at,unpublish_at,status",
    )
    .eq("id", id)
    .eq("kind", "page")
    .eq("status", "published")
    .maybeSingle();
  if (error) throw new Error("Approved reference is unavailable.");
  if (
    !source ||
    !source.slug.startsWith("assistant-") ||
    !source.approved_at ||
    new Date(source.approved_at) > new Date() ||
    (source.market && source.market !== market) ||
    (source.locale !== locale && source.locale !== "en") ||
    !isLive(source)
  )
    notFound();
  return (
    <article className="section page-section page-prose">
      <p className="eyebrow">RIWAY-APPROVED REFERENCE</p>
      <h1 lang={source.locale}>{source.title}</h1>
      <div className="content-body" lang={source.locale}>
        {source.body}
      </div>
      <p className="small muted">
        Approved {new Date(source.approved_at).toISOString().slice(0, 10)}. For
        current product labels or personal assistance, contact RIWAY support.
      </p>
    </article>
  );
}
