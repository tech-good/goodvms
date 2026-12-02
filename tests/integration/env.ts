import { sql } from "drizzle-orm";
import { connect } from "@/data/db";
import { generateKeyFile, parseKeyFile } from "@/crypto/keys";

export const OWNER_URL = process.env.TEST_OWNER_URL ?? "postgres://vms_owner:test-owner@127.0.0.1:55432/vms";
export const APP_URL = process.env.TEST_APP_URL ?? "postgres://vms_app:test-app@127.0.0.1:55432/vms";
export const MAILPIT_API = process.env.TEST_MAILPIT_API ?? "http://127.0.0.1:58025/api/v1";
export const MAILPIT_SMTP_PORT = Number(process.env.TEST_MAILPIT_SMTP_PORT ?? 51025);

export const testKeys = () => parseKeyFile(JSON.stringify(generateKeyFile()));

/** The owner role, for setting up test states the app role may not create. */
export const owner = connect(OWNER_URL, 2);

/** Empties the app's tables and resets settings, as the owner. */
export async function reset() {
  await owner.db.execute(sql`TRUNCATE people, data_keys, audit_log, notice_versions, consents, auth_tokens,
    sign_in_attempts, team_factors, recovery_codes, sessions, known_devices, email_outbox, events, event_roles, event_signups, backups, brand_logo, brand_photos, programmes, programme_sessions, programme_members, session_attendance, certificates, certificate_signature, checkin_displays, feedback, follow_ups, listing_photos RESTART IDENTITY CASCADE`);
  await owner.db.execute(sql`UPDATE alert_state SET last_audit_id = 0`);
  await owner.db.execute(sql`UPDATE email_health SET ok = true, problem = NULL, checked_at = NULL, last_ok_at = NULL`);
  await owner.db.execute(sql`UPDATE settings SET organisation_name = 'Harbour Food Bank', guardian_consent_age = 16, time_zone = 'UTC', portal_title = '', portal_description = '', welcome_text = '', footer_contact = '', accent_colour = '', reminder_hours = 24, cancellation_cutoff_hours = 24, retention_months = 24, audit_retention_months = 12,
    session_idle_minutes = 30, session_max_hours = 8, skill_tags = '{}', reviewed_at = NULL, fields_required_at = NULL, social_links = '{}', map_service = 'openstreetmap', certificate_design = 'classic', signatory_name = '', signatory_title = '', certificate_verification = false, demo = false,
    profile_fields = '{"preferredName":"optional","phone":"optional","address":"off","dateOfBirth":"off","emergencyContacts":"off","healthNotes":"off","languagesSpoken":"off","skills":"off","availability":"off"}'`);
}

export async function clearMailpit() {
  await fetch(`${MAILPIT_API}/messages`, { method: "DELETE" });
}

export type MailpitMessage = { ID: string; To: { Address: string }[]; Subject: string };

export async function mailpitMessages(): Promise<MailpitMessage[]> {
  const res = await fetch(`${MAILPIT_API}/messages`);
  return ((await res.json()) as { messages: MailpitMessage[] }).messages;
}

export async function mailpitText(id: string): Promise<string> {
  const res = await fetch(`${MAILPIT_API}/message/${id}`);
  return ((await res.json()) as { Text: string }).Text;
}
