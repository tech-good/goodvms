import { appOrigin } from "@/access/cookies";
import { defineRoute } from "@/access/define";
import { notFound, pdfResponse } from "@/certificates/response";
import { certificatePdf } from "@/data/certificates";

export const dynamic = "force-dynamic";

// CRT-6: a volunteer downloads a certificate sent to them, while it's valid.
export const GET = defineRoute({ roles: ["volunteer"] }, async (_request, { caller, params }) => {
  const { id } = (await params) as { id: string };
  const pdf = await certificatePdf({ caller }, id, appOrigin());
  return pdf ? pdfResponse(pdf) : notFound();
});
