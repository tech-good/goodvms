import { appOrigin } from "@/access/cookies";
import { defineRoute } from "@/access/define";
import { notFound, pdfResponse } from "@/certificates/response";
import { certificatesBatchPdf } from "@/data/certificates";

export const dynamic = "force-dynamic";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// CRT-9, ACC-7: every valid certificate for an event or programme in one
// PDF, for admins with a fresh code. Logged, and every admin is alerted.
export const GET = defineRoute({ roles: ["admin"], stepUp: true }, async (request, { caller }) => {
  const query = new URL(request.url).searchParams;
  const event = query.get("event") ?? "";
  const programme = query.get("programme") ?? "";
  const scope = uuid.test(event) ? { eventId: event } : uuid.test(programme) ? { programmeId: programme } : null;
  if (!scope) return notFound();
  const pdf = await certificatesBatchPdf({ caller }, scope, appOrigin());
  return pdf ? pdfResponse(pdf) : notFound();
});
