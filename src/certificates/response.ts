import type { Pdf } from "@/data/certificates";
import { demoFile } from "@/demo/mode";

/** A certificate PDF as a download that no cache keeps (CRT-6). */
export function pdfResponse({ filename, pdf }: Pdf): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${demoFile(filename)}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const notFound = () => new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
