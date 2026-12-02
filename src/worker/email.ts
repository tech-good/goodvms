import type { Transporter } from "nodemailer";
import type { KeyRing } from "@/crypto/keys";
import type { Database } from "@/data/db";
import { recordEmailHealth } from "@/data/messaging";
import { certificateAttachment } from "@/data/certificates";
import { claimDueEmails, markFailed, markSent } from "@/data/outbox";
import { getSettings } from "@/data/settings";
import { isTemplate, render } from "@/email/templates";
import { log } from "@/log";

/** Sends every due email once. Returns how many were sent. */
export async function sendDueEmails(db: Database, keys: KeyRing, transport: Transporter, from: string, origin = process.env.APP_ORIGIN ?? ""): Promise<number> {
  const due = await claimDueEmails(db, keys);
  if (!due.length) return 0;
  const { organisationName } = await getSettings({ caller: { kind: "system", job: "email" }, db });
  let sent = 0;
  for (const email of due) {
    try {
      if (!isTemplate(email.template)) throw new Error(`Unknown template ${email.template}`);
      const message = render(email.template, email.payload, { organisation: organisationName, recipientName: email.recipientName });
      // CRT-3: a certificate goes as a PDF, drawn now (CRT-6). One revoked since it was queued doesn't go.
      let attachments: { filename: string; content: Buffer; contentType: string }[] | undefined;
      if (email.template === "certificate") {
        const pdf = await certificateAttachment(db, keys, String(email.payload.certificate), origin.replace(/\/$/, ""));
        if (!pdf) {
          await markSent(db, email.id);
          continue;
        }
        attachments = [{ filename: pdf.filename, content: pdf.pdf, contentType: "application/pdf" }];
      }
      const unsubscribe = typeof email.payload.unsubscribe === "string" ? email.payload.unsubscribe : null;
      await transport.sendMail({
        from,
        to: email.to,
        ...message,
        ...(attachments ? { attachments } : {}),
        // EML-5: one-click unsubscribe in email apps (RFC 8058), for announcements.
        ...(unsubscribe
          ? { headers: { "List-Unsubscribe": `<${unsubscribe.replace("/unsubscribe/", "/api/unsubscribe/")}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
          : {}),
      });
      await markSent(db, email.id);
      sent++;
    } catch (error) {
      // SMTP errors can quote the address; record only their kind.
      const code = (error as { code?: string }).code;
      const reason = error instanceof Error ? `${error.name}${code ? ` ${code}` : ""}` : "Error";
      await markFailed(db, email.id, email.attempts, reason);
      // AUD-3: the server itself failing, rather than one address, is a health problem.
      if (code && SERVER_FAILURES.has(code)) await recordEmailHealth(db, false, code);
      log.warn("Email not sent", { emailId: email.id, template: email.template, attempt: email.attempts, reason });
    }
  }
  if (sent) await recordEmailHealth(db, true);
  return sent;
}

const SERVER_FAILURES = new Set(["ECONNECTION", "ETIMEDOUT", "EAUTH", "ESOCKET", "EDNS", "ECONNREFUSED", "ETLS"]);

/** AUD-3: asks the mail server whether it would accept email, and records the answer. */
export async function checkEmailHealth(db: Database, transport: Transporter | null) {
  if (!transport) return recordEmailHealth(db, false, "not-configured");
  try {
    await transport.verify();
    await recordEmailHealth(db, true);
  } catch (error) {
    await recordEmailHealth(db, false, (error as { code?: string }).code ?? "unreachable");
  }
}
