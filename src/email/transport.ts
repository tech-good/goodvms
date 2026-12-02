import nodemailer, { type Transporter } from "nodemailer";
import { DEMO_MAIL_HOSTS } from "@/demo/mode";

// The organisation's own mail server is the app's only outbound
// connection besides the release feed (HRD-5). TLS is required unless
// SMTP_TLS=off, which is for a local test inbox only.

export type MailConfig = {
  host: string;
  port: number;
  tls: "starttls" | "tls" | "off";
  user?: string;
  password?: string;
  from: string;
};

export function mailConfigFromEnv(env: Record<string, string | undefined>): MailConfig | null {
  if (!env.SMTP_HOST) return null;
  const tls = (env.SMTP_TLS ?? "starttls") as MailConfig["tls"];
  if (!["starttls", "tls", "off"].includes(tls)) throw new Error("SMTP_TLS must be starttls, tls or off.");
  if (!env.MAIL_FROM) throw new Error("MAIL_FROM isn't set: the address email comes from.");
  // DEMO-3: a demo sends only to its test inbox.
  if (env.VMS_DEMO === "1" && !DEMO_MAIL_HOSTS.includes(env.SMTP_HOST)) throw new Error(`A demo sends email only to its test inbox, not to ${env.SMTP_HOST} (DEMO-3).`);
  return {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT ?? (tls === "tls" ? 465 : 587)),
    tls,
    user: env.SMTP_USER || undefined,
    password: env.SMTP_PASSWORD || undefined,
    from: env.MAIL_FROM,
  };
}

export function createTransport(config: MailConfig): Transporter {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.tls === "tls",
    requireTLS: config.tls === "starttls",
    ignoreTLS: config.tls === "off",
    auth: config.user ? { user: config.user, pass: config.password ?? "" } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}
