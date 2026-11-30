import { createHash } from "node:crypto";
import { z } from "zod";
import { billingPdfLimit, billingPdfSchema } from "@/lib/billing-documents";
import { session } from "@/lib/data";
import { failure } from "@/lib/http";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return failure("Billing document unavailable.", 404);
  const { user, client } = await session();
  if (!user) return failure("Sign in required.", 401);
  const { data, error } = await client.rpc("download_order_billing_document", {
    p_id: id.data,
    p_staff: new URL(request.url).searchParams.get("view") === "staff",
  });
  if (error) {
    if (error.code === "42501")
      return failure("Billing document unavailable.", 404);
    if (error.code === "P0001")
      return failure("Download limit reached. Please try later.", 429);
    return failure("Billing documents could not be reached.", 503);
  }
  const parsed = billingPdfSchema.safeParse(data);
  if (!parsed.success || parsed.data.id !== id.data)
    return failure("Billing document could not be verified.", 503);
  const pdf = Buffer.from(parsed.data.pdf, "base64");
  if (
    pdf.byteLength < 15 ||
    pdf.byteLength > billingPdfLimit ||
    createHash("sha256").update(pdf).digest("hex") !== parsed.data.sha256
  )
    return failure("Billing document could not be verified.", 503);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.byteLength),
      "Content-Disposition": `attachment; filename="riway-${parsed.data.kind.replace("_", "-")}-${id.data}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
