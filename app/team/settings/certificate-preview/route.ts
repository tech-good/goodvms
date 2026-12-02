import { appOrigin } from "@/access/cookies";
import { defineRoute } from "@/access/define";
import { DESIGNS, type Design } from "@/certificates/pdf";
import { notFound } from "@/certificates/response";
import { previewPdf } from "@/data/certificates";
import { demoFile } from "@/demo/mode";

export const dynamic = "force-dynamic";

// CRT-10: a design with sample text, opened in the browser, for admins choosing one.
export const GET = defineRoute({ roles: ["admin"] }, async (request, { caller }) => {
  const design = new URL(request.url).searchParams.get("design") ?? "";
  if (!(DESIGNS as readonly string[]).includes(design)) return notFound();
  const pdf = await previewPdf({ caller }, design as Design, appOrigin());
  return new Response(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${demoFile(`certificate-${design}.pdf`)}"`, "Cache-Control": "no-store" },
  });
});
