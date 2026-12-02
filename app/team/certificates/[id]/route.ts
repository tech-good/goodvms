import { appOrigin } from "@/access/cookies";
import { defineRoute } from "@/access/define";
import { notFound, pdfResponse } from "@/certificates/response";
import { certificatePdf } from "@/data/certificates";

export const dynamic = "force-dynamic";

// CRT-6: staff download one certificate. Logged as viewing personal data.
export const GET = defineRoute({ roles: ["admin", "staff"] }, async (_request, { caller, params }) => {
  const { id } = (await params) as { id: string };
  const pdf = await certificatePdf({ caller }, id, appOrigin());
  return pdf ? pdfResponse(pdf) : notFound();
});
