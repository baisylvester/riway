import { z } from "zod";
import { session, staffAccess } from "@/lib/data";
import { courierWaybillLimit } from "@/services/ninjavan-test";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = z.uuid().safeParse((await params).id);
  const denied = () =>
    new Response(null, {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (!id.success) return denied();
  const { allowed, mfa } = await staffAccess();
  if (!allowed || !mfa) return denied();
  const { client } = await session();
  const { data, error } = await client.rpc("get_courier_test_waybill", {
    p_order: id.data,
  });
  if (error || typeof data !== "string" || data.length > 710000)
    return denied();
  const pdf = Uint8Array.from(Buffer.from(data, "base64"));
  if (
    pdf.length > courierWaybillLimit ||
    Buffer.from(pdf.subarray(0, 5)).toString("ascii") !== "%PDF-"
  )
    return denied();
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="sandbox-waybill-${id.data.slice(0, 8)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
