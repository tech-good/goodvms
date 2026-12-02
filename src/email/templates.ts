import { createTranslator } from "use-intl/core";
import { isDemo } from "@/demo/mode";
import messages from "../../messages/en.json";

// Email templates (EML-2, simplified for the MVP: English, not yet
// editable). Text comes from messages/en.json like the interface's.
// Every email has a plain-text part; the HTML part is the same text.

export const TEMPLATES = {
  "confirm-email": ["link"],
  "already-registered": ["link"],
  "sign-in-link": ["link"],
  invitation: ["link", "role"],
  "new-device": ["device"],
  "security-change": ["change"],
  "recovery-code-used": ["remaining"],
  "admin-team-member-added": ["role"],
  "admin-made-admin": [],
  "admin-security-change": ["change"],
  "signup-confirmed": ["event", "role", "when", "place", "link"],
  "event-changed": ["event", "when", "place", "link"],
  "event-cancelled": ["event", "when"],
  "signup-cancelled": ["event", "role", "when", "link"],
  "event-reminder": ["event", "role", "when", "place", "link"],
  "programme-joined": ["programme", "schedule", "place", "link"],
  "programme-left": ["programme", "link"],
  "programme-changed": ["programme", "schedule", "place", "link"],
  "programme-cancelled": ["programme"],
  "session-changed": ["programme", "when", "place", "link"],
  "session-cancelled": ["programme", "when", "link"],
  "session-reminder": ["programme", "when", "place", "link"],
  "staff-message": ["subject", "body", "event", "link"],
  "announcement": ["subject", "body", "unsubscribe"],
  "admin-alert": ["kind", "link"],
  "retention-warning": ["months", "link"],
  "profile-incomplete": ["fields", "link"],
  "thank-you": ["activity", "when", "hours", "link"],
  certificate: ["activity", "certificate", "link"],
  "follow-up-digest": ["count", "link"],
} as const satisfies Record<string, readonly string[]>;

export type TemplateName = keyof typeof TEMPLATES;
export type Payload = Record<string, string | number>;

export type RenderedEmail = { subject: string; text: string; html: string };

// Strict: a template that doesn't parse or misses a value throws, so a
// test fails and the worker never sends placeholder text.
const t = createTranslator({
  locale: "en",
  messages,
  namespace: "Email",
  onError: (error) => {
    throw error;
  },
});

const demoT = createTranslator({ locale: "en", messages, namespace: "Demo" });

/** Values that choose between wordings. ICU option names can't contain hyphens, so the templates use underscores. */
const SELECTORS = new Set(["kind", "change", "role"]);

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function isTemplate(name: string): name is TemplateName {
  return Object.hasOwn(TEMPLATES, name);
}

export function render(
  template: TemplateName,
  payload: Payload,
  context: { organisation: string; recipientName: string; demo?: boolean },
): RenderedEmail {
  for (const key of TEMPLATES[template]) {
    if (payload[key] === undefined) throw new Error(`Email ${template} needs ${key}.`);
  }
  const values = {
    ...Object.fromEntries(Object.entries(payload).map(([k, v]) => [k, SELECTORS.has(k) ? String(v).replace(/-/g, "_") : v])),
    organisation: context.organisation || t("defaultOrganisation"),
  };
  // DEMO-4: "[DEMO]" in every subject, and a demo line first in every email.
  const demo = context.demo ?? isDemo();
  const subject = `${demo ? "[DEMO] " : ""}${t(`${template}.subject`, values)}`;
  const body = t(`${template}.body`, values);
  const link = typeof payload.link === "string" ? payload.link : undefined;
  const greeting = t("greeting", { name: context.recipientName });
  const footer = t("footer", { organisation: values.organisation });

  const demoLine = demo ? [demoT("emailLine")] : [];
  const text = [...demoLine.flatMap((l) => [l, ""]), greeting, "", body, ...(link ? ["", link] : []), "", footer].join("\n");
  const paragraphs = [...demoLine, greeting, ...body.split("\n\n"), footer].map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`);
  // The link says what it does ("Sign in", "See the event"), where the template names it.
  // Plain text, without values, so it's read from the messages as it is.
  const action = (messages.Email[template] as { action?: string }).action ?? t("openLink");
  if (link) paragraphs.splice(paragraphs.length - 1, 0, `<p><a href="${escapeHtml(link)}">${escapeHtml(action)}</a></p>`);
  const html = `<!doctype html><html lang="en"><body style="font-family:system-ui,sans-serif;line-height:1.5;max-width:36rem">${paragraphs.join("")}</body></html>`;
  return { subject, text, html };
}
