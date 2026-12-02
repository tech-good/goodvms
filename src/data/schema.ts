import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Columns marked (E) hold values encrypted with their owner's data key
// (ENC-1, src/crypto/envelope.ts); (B) marks the email blind index (ENC-3).
// IDs exposed anywhere are random version 4 UUIDs, 122 random bits (ACC-6).
// Secrets that only need comparing (tokens, codes, session IDs) are stored
// as SHA-256 hashes, never as themselves.

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const at = (name: string) => timestamp(name, { withTimezone: true });

export const OPTIONAL_FIELDS = [
  "preferredName",
  "phone",
  "address",
  "dateOfBirth",
  "emergencyContacts",
  "healthNotes",
  "languagesSpoken",
  "skills",
  "availability",
] as const;
export type OptionalField = (typeof OPTIONAL_FIELDS)[number];
export type FieldSetting = "off" | "optional" | "required";
export type ProfileFields = Record<OptionalField, FieldSetting>;

/** BRD-7: the networks the footer links to, in this order. */
export const SOCIAL_NETWORKS = ["website", "facebook", "instagram", "linkedin", "youtube", "x", "tiktok"] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];
export type SocialLinks = Partial<Record<SocialNetwork, string>>;

export const DEFAULT_PROFILE_FIELDS: ProfileFields = {
  preferredName: "optional",
  phone: "optional",
  address: "off",
  dateOfBirth: "off",
  emergencyContacts: "off",
  healthNotes: "off",
  languagesSpoken: "off",
  skills: "off",
  availability: "off",
};

/** The organisation's settings: a single row. */
export const settings = pgTable(
  "settings",
  {
    id: smallint("id").primaryKey().default(1),
    organisationName: text("organisation_name").notNull().default(""),
    timeZone: text("time_zone").notNull().default("UTC"),
    /** PRV-3 */
    guardianConsentAge: smallint("guardian_consent_age").notNull().default(16),
    /** SESS-1 */
    sessionIdleMinutes: smallint("session_idle_minutes").notNull().default(30),
    sessionMaxHours: smallint("session_max_hours").notNull().default(8),
    /** VOL-4: which optional profile fields are collected. */
    profileFields: jsonb("profile_fields").$type<ProfileFields>().notNull().default(DEFAULT_PROFILE_FIELDS),
    skillTags: text("skill_tags").array().notNull().default(sql`'{}'::text[]`),
    /** BRD-1: plain text, never HTML (BRD-3). */
    welcomeText: text("welcome_text").notNull().default(""),
    footerContact: text("footer_contact").notNull().default(""),
    /** BRD-1, BRD-2: the accent colour for light screens, checked for contrast. Empty for the default. */
    accentColour: text("accent_colour").notNull().default(""),
    /** BRD-7: the organisation's website and social pages, https only. */
    socialLinks: jsonb("social_links").$type<SocialLinks>().notNull().default({}),
    /** PUB-18: where locations link to. */
    mapService: text("map_service", { enum: ["openstreetmap", "google", "apple"] }).notNull().default("openstreetmap"),
    /** PUB-8: the portal home page's title and description, for search engines. */
    portalTitle: text("portal_title").notNull().default(""),
    portalDescription: text("portal_description").notNull().default(""),
    /** SGN-2: volunteers may cancel until this many hours before an event. */
    cancellationCutoffHours: smallint("cancellation_cutoff_hours").notNull().default(24),
    /** SGN-4: reminders go this many hours before an event; 0 turns them off. */
    reminderHours: smallint("reminder_hours").notNull().default(24),
    /** PRV-7: volunteers inactive this long are erased, after a warning 30 days before. */
    retentionMonths: smallint("retention_months").notNull().default(24),
    /** AUD-4: audit entries are kept this long. */
    auditRetentionMonths: smallint("audit_retention_months").notNull().default(12),
    /** When an admin last saved these settings, for the overview's first steps. */
    reviewedAt: at("reviewed_at"),
    /** VOL-14: when a profile field last became required. */
    fieldsRequiredAt: at("fields_required_at"),
    /** DEMO-5: set by the demo's seed; a real installation won't start on a database that has it. */
    demo: boolean("demo").notNull().default(false),
    /** CRT-10: the certificates' design. */
    certificateDesign: text("certificate_design", { enum: ["classic", "modern", "minimal"] }).notNull().default("classic"),
    /** CRT-4: who signs certificates. */
    signatoryName: text("signatory_name").notNull().default(""),
    signatoryTitle: text("signatory_title").notNull().default(""),
    /** CRT-7: the public verification page, off until an admin turns it on (assumed). */
    certificateVerification: boolean("certificate_verification").notNull().default(false),
    createdAt,
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("settings_single_row", sql`${t.id} = 1`),
    check("settings_guardian_age", sql`${t.guardianConsentAge} BETWEEN 13 AND 21`),
    check("settings_session_idle", sql`${t.sessionIdleMinutes} BETWEEN 15 AND 60`),
    check("settings_session_max", sql`${t.sessionMaxHours} BETWEEN 4 AND 12`),
    check("settings_cancellation_cutoff", sql`${t.cancellationCutoffHours} BETWEEN 0 AND 168`),
    check("settings_reminder_hours", sql`${t.reminderHours} BETWEEN 0 AND 168`),
    check("settings_retention", sql`${t.retentionMonths} BETWEEN 6 AND 120`),
    check("settings_audit_retention", sql`${t.auditRetentionMonths} BETWEEN 3 AND 120`),
  ],
);

export const people = pgTable(
  "people",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["volunteer", "team"] }).notNull(),
    role: text("role", { enum: ["admin", "staff", "viewer", "volunteer"] }).notNull(),
    /**
     * pending: signed up, email not yet confirmed (VOL-3).
     * invited: a team member who hasn't accepted their invitation (STF-2).
     */
    status: text("status", { enum: ["pending", "invited", "active", "suspended"] }).notNull().default("active"),
    email: text("email").notNull(), // (E)
    emailIndex: text("email_index").notNull().unique(), // (B)
    fullName: text("full_name").notNull(), // (E)
    preferredName: text("preferred_name"), // (E)
    phone: text("phone"), // (E)
    address: text("address"), // (E)
    dateOfBirth: text("date_of_birth"), // (E)
    emergencyContacts: text("emergency_contacts"), // (E) JSON
    healthNotes: text("health_notes"), // (E)
    /** VOL-13: when they can usually help, as free text. */
    availability: text("availability"), // (E)
    languagesSpoken: text("languages_spoken").array().notNull().default(sql`'{}'::text[]`),
    skills: text("skills").array().notNull().default(sql`'{}'::text[]`),
    /** Team members only: Argon2id (AUTH-2). */
    passwordHash: text("password_hash"),
    /** EML-5: no announcements. Confirmations, reminders and changes still come. */
    announcementsOptOut: boolean("announcements_opt_out").notNull().default(false),
    /** ENG-2: no thank-you emails after events and sessions. */
    thankYousOptOut: boolean("thank_yous_opt_out").notNull().default(false),
    failedSignIns: smallint("failed_sign_ins").notNull().default(0),
    lockedUntil: at("locked_until"),
    confirmedAt: at("confirmed_at"),
    lastActiveAt: at("last_active_at"),
    /** PRV-7: when the 30-day warning before erasure was sent. */
    retentionWarnedAt: at("retention_warned_at"),
    /** VOL-14: when their profile was last checked for newly required fields. */
    profileCheckedAt: at("profile_checked_at"),
    createdAt,
  },
  (t) => [
    check("people_role_matches_kind", sql`(${t.kind} = 'volunteer') = (${t.role} = 'volunteer')`),
    check("people_volunteers_have_no_password", sql`${t.kind} = 'team' OR ${t.passwordHash} IS NULL`),
  ],
);

/** One data key per person, wrapped by a key-encryption key (ENC-2). Deleted on erasure (ENC-6). */
export const dataKeys = pgTable(
  "data_keys",
  {
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    wrappedKey: text("wrapped_key").notNull(),
    kekVersion: integer("kek_version").notNull(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.ownerId, t.version] })],
);

/** Published privacy notices (PRV-1). */
export const noticeVersions = pgTable("notice_versions", {
  version: integer("version").primaryKey(),
  text: text("text").notNull(),
  publishedAt: at("published_at").notNull().defaultNow(),
  publishedBy: uuid("published_by"),
});

/** Who agreed to which notice, when and how (VOL-2, PRV-2). */
export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    noticeVersion: integer("notice_version")
      .notNull()
      .references(() => noticeVersions.version),
    method: text("method", { enum: ["sign-up", "review"] }).notNull(),
    at: at("at").notNull().defaultNow(),
  },
  (t) => [index("consents_person").on(t.personId)],
);

/** Single-use links: email confirmation, sign-in, invitations, first-admin set-up. */
export const authTokens = pgTable(
  "auth_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    purpose: text("purpose", { enum: ["confirm-email", "sign-in", "invitation", "first-admin"] }).notNull(),
    personId: uuid("person_id").references(() => people.id, { onDelete: "cascade" }),
    /** PUB-4: the event role a visitor started signing up for, completed once they're signed in. */
    intentRoleId: uuid("intent_role_id"),
    /** PUB-4: a programme a visitor started joining, completed once they're signed in. */
    intentProgrammeId: uuid("intent_programme_id"),
    /** CHK-4: a check-in a volunteer started while signed out, with a pass (plan 5.6). */
    intentCheckinId: uuid("intent_checkin_id"),
    expiresAt: at("expires_at").notNull(),
    usedAt: at("used_at"),
    createdAt,
  },
  (t) => [index("auth_tokens_person").on(t.personId)],
);

/**
 * A team sign-in that passed the password and waits for its one-time code
 * (AUTH-1, AUTH-6), or a new team member setting up their authenticator
 * app (STF-2). Its ID lives in a short-lived cookie.
 */
export const signInAttempts = pgTable("sign_in_attempts", {
  idHash: text("id_hash").primaryKey(),
  purpose: text("purpose", { enum: ["code", "enrol"] }).notNull(),
  personId: uuid("person_id")
    .notNull()
    .references(() => people.id, { onDelete: "cascade" }),
  failedCodes: smallint("failed_codes").notNull().default(0),
  expiresAt: at("expires_at").notNull(),
  createdAt,
});

/** A team member's authenticator app (AUTH-4). */
export const teamFactors = pgTable("team_factors", {
  personId: uuid("person_id")
    .primaryKey()
    .references(() => people.id, { onDelete: "cascade" }),
  totpSecret: text("totp_secret").notNull(), // (E)
  /** A replacement being set up (AUTH-8), until its first code is confirmed. */
  pendingSecret: text("pending_secret"), // (E)
  lastUsedStep: bigint("last_used_step", { mode: "number" }),
  /** Null until the first code is confirmed. */
  enabledAt: at("enabled_at"),
  createdAt,
});

/** AUTH-7 */
export const recoveryCodes = pgTable(
  "recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: at("used_at"),
    createdAt,
  },
  (t) => [index("recovery_codes_person").on(t.personId)],
);

/** Server-side sessions (SESS-5). The cookie holds the ID; this table only its hash. */
export const sessions = pgTable(
  "sessions",
  {
    idHash: text("id_hash").primaryKey(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    lastActiveAt: at("last_active_at").notNull().defaultNow(),
    lastStepUpAt: at("last_step_up_at").notNull().defaultNow(),
    ip: text("ip"), // (E)
    device: text("device"), // (E)
    createdAt,
  },
  (t) => [index("sessions_person").on(t.personId)],
);

/** Devices a team member has signed in from, by a hash of a device cookie (AUTH-9). */
export const knownDevices = pgTable(
  "known_devices",
  {
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    deviceHash: text("device_hash").notNull(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.personId, t.deviceHash] })],
);

/**
 * Email waiting to be sent by the worker (EML). The address is decrypted
 * only when sending; the payload, which can hold links, is encrypted.
 */
export const emailOutbox = pgTable(
  "email_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    template: text("template").notNull(),
    payload: text("payload").notNull(), // (E) JSON
    status: text("status", { enum: ["pending", "sent", "failed"] }).notNull().default("pending"),
    attempts: smallint("attempts").notNull().default(0),
    nextAttemptAt: at("next_attempt_at").notNull().defaultNow(),
    lastError: text("last_error"),
    sentAt: at("sent_at"),
    createdAt,
  },
  (t) => [index("email_outbox_due").on(t.status, t.nextAttemptAt)],
);

/**
 * One-off events (EVT-1). Titles, descriptions and places aren't personal
 * data, so they stay readable for search and the portal. Times are stored
 * as instants, with the time zone they were entered in.
 */
export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    /** PUB-8: the description search engines show; defaults to the start of the description. */
    summary: text("summary"),
    startsAt: at("starts_at").notNull(),
    endsAt: at("ends_at").notNull(),
    timeZone: text("time_zone").notNull(),
    location: text("location").notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    visibility: text("visibility", { enum: ["public", "volunteers"] }).notNull().default("public"),
    status: text("status", { enum: ["scheduled", "cancelled"] }).notNull().default("scheduled"),
    /** ENG-2: staff can turn thank-you emails off for an event. */
    thankYous: boolean("thank_yous").notNull().default(true),
    createdBy: uuid("created_by"),
    cancelledAt: at("cancelled_at"),
    createdAt,
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("events_ends_after_start", sql`${t.endsAt} > ${t.startsAt}`),
    index("events_upcoming").on(t.status, t.startsAt),
  ],
);

/** EVT-2: the roles volunteers sign up for, each with its own capacity. */
export const eventRoles = pgTable(
  "event_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    capacity: integer("capacity").notNull(),
    skills: text("skills").array().notNull().default(sql`'{}'::text[]`),
    position: integer("position").notNull().default(0),
    createdAt,
  },
  (t) => [check("event_roles_capacity", sql`${t.capacity} BETWEEN 1 AND 10000`), index("event_roles_event").on(t.eventId)],
);

/**
 * SGN-1, HRS-1, HRS-2: who signed up for which role, whether they came,
 * and their hours. One place per event per volunteer (assumed). When a
 * volunteer is erased their rows stay, unlinked, so hours still count in
 * totals (HRS-5).
 */
export const SIGNUP_STATUSES = ["signed-up", "cancelled", "attended", "no-show", "late-cancellation"] as const;
export type SignupStatus = (typeof SIGNUP_STATUSES)[number];

export const eventSignups = pgTable(
  "event_signups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => eventRoles.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    status: text("status", { enum: SIGNUP_STATUSES }).notNull().default("signed-up"),
    /** HRS-2: recorded when marked attended, as the event's length unless adjusted. */
    minutes: integer("minutes"),
    adjustmentReason: text("adjustment_reason"), // (E)
    markedBy: uuid("marked_by"),
    markedAt: at("marked_at"),
    /** SGN-4: when the reminder was queued, so it goes once. */
    remindedAt: at("reminded_at"),
    /** ENG-1: when the thank-you was queued, so it goes once. */
    thankedAt: at("thanked_at"),
    cancelledAt: at("cancelled_at"),
    createdAt,
  },
  (t) => [
    uniqueIndex("event_signups_one_place_per_event").on(t.eventId, t.personId).where(sql`${t.status} <> 'cancelled'`),
    index("event_signups_role").on(t.roleId, t.status),
    index("event_signups_person").on(t.personId),
    check("event_signups_minutes", sql`${t.minutes} IS NULL OR ${t.minutes} BETWEEN 0 AND 1440`),
  ],
);

/**
 * PRG-1, PRG-2: a programme, with a schedule of sessions: one-time, or an
 * RFC 5545 recurrence rule (src/domain/recurrence.ts) from a local start
 * date, at local times in the organisation's time zone. No personal data.
 */
export const programmes = pgTable(
  "programmes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    /** PUB-8: the description search engines show; defaults to the start of the description. */
    summary: text("summary"),
    location: text("location").notNull(),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    visibility: text("visibility", { enum: ["public", "volunteers"] }).notNull().default("public"),
    status: text("status", { enum: ["active", "cancelled"] }).notNull().default("active"),
    /** ENG-2: staff can turn thank-you emails off for a programme. */
    thankYous: boolean("thank_yous").notNull().default(true),
    timeZone: text("time_zone").notNull(),
    /** The first session's local date (YYYY-MM-DD), the rule's DTSTART. */
    startDate: text("start_date").notNull(),
    /** Local times (HH:MM) every session follows unless changed on its own (PRG-3). */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /** Null for a one-time programme. */
    rrule: text("rrule"),
    /** PRG-6: optional. */
    memberLimit: integer("member_limit"),
    createdBy: uuid("created_by"),
    cancelledAt: at("cancelled_at"),
    createdAt,
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("programmes_times", sql`${t.endTime} > ${t.startTime}`),
    check("programmes_member_limit", sql`${t.memberLimit} IS NULL OR ${t.memberLimit} BETWEEN 1 AND 10000`),
    index("programmes_status").on(t.status),
  ],
);

/**
 * PRG-2, PRG-3: a programme's sessions, generated from its rule some months
 * ahead. `occurrence` is the date the rule gave it; a session staff skipped
 * (cancelled) or changed on its own (`changed`) keeps that when the rule is
 * expanded again.
 */
export const programmeSessions = pgTable(
  "programme_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id")
      .notNull()
      .references(() => programmes.id, { onDelete: "cascade" }),
    occurrence: text("occurrence").notNull(),
    startsAt: at("starts_at").notNull(),
    endsAt: at("ends_at").notNull(),
    /** This session's own place, when it isn't the programme's. */
    location: text("location"),
    status: text("status", { enum: ["scheduled", "cancelled"] }).notNull().default("scheduled"),
    changed: boolean("changed").notNull().default(false),
    /** SGN-4: when the members' reminders were queued, so they go once. */
    remindedAt: at("reminded_at"),
    createdAt,
  },
  (t) => [
    uniqueIndex("programme_sessions_occurrence").on(t.programmeId, t.occurrence),
    index("programme_sessions_upcoming").on(t.status, t.startsAt),
    check("programme_sessions_ends_after_start", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/** SGN-6, SGN-7, PRG-7: who belongs to a programme, and which of its weekly days they come. */
export const programmeMembers = pgTable(
  "programme_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    programmeId: uuid("programme_id")
      .notNull()
      .references(() => programmes.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    status: text("status", { enum: ["member", "left"] }).notNull().default("member"),
    /** PRG-7: weekday codes (MO to SU) they come on; empty for every session. */
    days: text("days").array().notNull().default(sql`'{}'::text[]`),
    joinedAt: at("joined_at").notNull().defaultNow(),
    leftAt: at("left_at"),
  },
  (t) => [
    uniqueIndex("programme_members_once").on(t.programmeId, t.personId).where(sql`${t.status} = 'member'`),
    index("programme_members_person").on(t.personId),
  ],
);

/** HRS-1, HRS-2: each member's attendance at each session, and the hours it counts. */
export const sessionAttendance = pgTable(
  "session_attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => programmeSessions.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    status: text("status", { enum: ["attended", "absent"] }).notNull(),
    /** HRS-2: the session's length when attended, unless adjusted. */
    minutes: integer("minutes"),
    adjustmentReason: text("adjustment_reason"), // (E)
    markedBy: uuid("marked_by"),
    markedAt: at("marked_at").notNull().defaultNow(),
    /** ENG-1: when the thank-you was queued, so it goes once. */
    thankedAt: at("thanked_at"),
  },
  (t) => [
    uniqueIndex("session_attendance_once").on(t.sessionId, t.personId),
    index("session_attendance_person").on(t.personId),
    check("session_attendance_minutes", sql`${t.minutes} IS NULL OR ${t.minutes} BETWEEN 0 AND 1440`),
  ],
);

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

/**
 * ENG-3: a volunteer's rating of one event or session they attended, from
 * the thank-you email's page. The comment is encrypted with their data
 * key; erasing them removes it and unlinks the rating (HRS-5).
 */
export const feedback = pgTable(
  "feedback",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    signupId: uuid("signup_id").references(() => eventSignups.id, { onDelete: "cascade" }),
    attendanceId: uuid("attendance_id").references(() => sessionAttendance.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    programmeId: uuid("programme_id").references(() => programmes.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    /** 3 Great, 2 OK, 1 Not great. */
    rating: smallint("rating").notNull(),
    comment: text("comment"), // (E)
    createdAt,
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("feedback_signup").on(t.signupId),
    uniqueIndex("feedback_attendance").on(t.attendanceId),
    index("feedback_event").on(t.eventId),
    index("feedback_programme").on(t.programmeId),
    check("feedback_rating", sql`${t.rating} BETWEEN 1 AND 3`),
    check("feedback_one_target", sql`(${t.signupId} IS NULL) <> (${t.attendanceId} IS NULL)`),
  ],
);

/**
 * ENG-4, ENG-5: a regular volunteer who seems to have stopped, for staff
 * to follow up: from events, or from one programme. Open until someone
 * follows up, or the volunteer comes back. The note is encrypted with the
 * volunteer's data key; the volunteer never sees any of it.
 */
export const followUps = pgTable(
  "follow_ups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["events", "programme"] }).notNull(),
    programmeId: uuid("programme_id").references(() => programmes.id, { onDelete: "cascade" }),
    /** When they last came, so the same absence isn't listed twice. */
    lastAttendedAt: at("last_attended_at").notNull(),
    detectedAt: at("detected_at").notNull().defaultNow(),
    /** ENG-5: when the weekly digest counted it. */
    notifiedAt: at("notified_at"),
    closedAt: at("closed_at"),
    closedReason: text("closed_reason", { enum: ["followed-up", "returned", "left"] }),
    closedBy: uuid("closed_by"),
    note: text("note"), // (E)
  },
  (t) => [
    uniqueIndex("follow_ups_open_events").on(t.personId).where(sql`${t.closedAt} IS NULL AND ${t.kind} = 'events'`),
    uniqueIndex("follow_ups_open_programme").on(t.personId, t.programmeId).where(sql`${t.closedAt} IS NULL AND ${t.kind} = 'programme'`),
    index("follow_ups_person").on(t.personId),
    check("follow_ups_programme", sql`(${t.kind} = 'programme') = (${t.programmeId} IS NOT NULL)`),
  ],
);

/**
 * CHK-1 to CHK-3: a check-in display for an event or one programme
 * session. Its codes come from its secret; it's valid from 30 minutes
 * before the start until the end, unless staff stop it. No personal data.
 */
export const checkinDisplays = pgTable(
  "checkin_displays",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => programmeSessions.id, { onDelete: "cascade" }),
    /** 32 random bytes, base64url. */
    secret: text("secret").notNull(),
    validFrom: at("valid_from").notNull(),
    validUntil: at("valid_until").notNull(),
    revokedAt: at("revoked_at"),
    createdBy: uuid("created_by"),
    createdAt,
  },
  (t) => [
    check("checkin_displays_one_target", sql`(${t.eventId} IS NULL) <> (${t.sessionId} IS NULL)`),
    check("checkin_displays_window", sql`${t.validUntil} > ${t.validFrom}`),
    index("checkin_displays_live").on(t.validUntil),
  ],
);

/**
 * EVT-5, PRG-8: one photo for an event or a programme, re-encoded as WebP
 * at two widths without the upload's metadata, with its alternative text.
 */
export const listingPhotos = pgTable(
  "listing_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
    programmeId: uuid("programme_id").references(() => programmes.id, { onDelete: "cascade" }),
    alt: text("alt").notNull(),
    large: bytea("large").notNull(),
    small: bytea("small").notNull(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("listing_photos_event").on(t.eventId),
    uniqueIndex("listing_photos_programme").on(t.programmeId),
    check("listing_photos_one_target", sql`(${t.eventId} IS NULL) <> (${t.programmeId} IS NULL)`),
  ],
);

/** CRT-4: the signatory's signature image, re-encoded as PNG. One row. */
export const certificateSignature = pgTable(
  "certificate_signature",
  {
    id: smallint("id").primaryKey().default(1),
    data: bytea("data").notNull(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [check("certificate_signature_single_row", sql`${t.id} = 1`), check("certificate_signature_size", sql`octet_length(${t.data}) <= 1048576`)],
);

/**
 * CRT-1 to CRT-8: a certificate's record: what it says, kept as issued so
 * later edits to the event don't change it. The PDF is made when needed
 * (CRT-6). Deleted with the volunteer (CRT-8).
 */
export const certificates = pgTable(
  "certificates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** CRT-7: 128 random bits, in base 32. */
    number: text("number").notNull().unique(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(), // (E)
    kind: text("kind", { enum: ["event", "programme"] }).notNull(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
    programmeId: uuid("programme_id").references(() => programmes.id, { onDelete: "set null" }),
    activity: text("activity").notNull(),
    /** Local dates, YYYY-MM-DD. */
    fromDate: text("from_date").notNull(),
    toDate: text("to_date").notNull(),
    minutes: integer("minutes").notNull(),
    sessions: integer("sessions"),
    issuedBy: uuid("issued_by"),
    issuedAt: at("issued_at").notNull().defaultNow(),
    sentAt: at("sent_at"),
    revokedAt: at("revoked_at"),
    revokedBy: uuid("revoked_by"),
  },
  (t) => [
    uniqueIndex("certificates_one_per_event").on(t.eventId, t.personId).where(sql`${t.revokedAt} IS NULL AND ${t.kind} = 'event'`),
    uniqueIndex("certificates_one_per_programme_range").on(t.programmeId, t.personId, t.fromDate, t.toDate).where(sql`${t.revokedAt} IS NULL AND ${t.kind} = 'programme'`),
    index("certificates_person").on(t.personId),
    check("certificates_minutes", sql`${t.minutes} >= 0`),
  ],
);

/** BRD-1: the organisation's logo: PNG, JPEG or WebP, at most 1 MB, never SVG (BRD-3). One row. */
export const brandLogo = pgTable(
  "brand_logo",
  {
    id: smallint("id").primaryKey().default(1),
    contentType: text("content_type", { enum: ["image/png", "image/jpeg", "image/webp"] }).notNull(),
    data: bytea("data").notNull(),
    /** BRD-8: square PNG icons made from the logo, for browser tabs and phone home screens. */
    icon32: bytea("icon_32"),
    icon180: bytea("icon_180"),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [check("brand_logo_single_row", sql`${t.id} = 1`), check("brand_logo_size", sql`octet_length(${t.data}) <= 1048576`)],
);

/**
 * BRD-5: the photos an admin has put in the home page's slideshow, in
 * place of the defaults. Re-encoded as WebP, at two widths.
 */
export const brandPhotos = pgTable(
  "brand_photos",
  {
    slot: smallint("slot").primaryKey(),
    alt: text("alt").notNull(),
    large: bytea("large").notNull(),
    small: bytea("small").notNull(),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("brand_photos_slot", sql`${t.slot} BETWEEN 1 AND 3`),
    check("brand_photos_alt", sql`char_length(${t.alt}) BETWEEN 1 AND 200`),
    check("brand_photos_size", sql`octet_length(${t.large}) + octet_length(${t.small}) <= 8388608`),
  ],
);

/** OPS-3, OPS-4, OPS-5: each backup made and each restore, with no personal data. */
export const backups = pgTable(
  "backups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["backup", "restore"] }).notNull(),
    file: text("file").notNull(),
    bytes: bigint("bytes", { mode: "number" }),
    ok: boolean("ok").notNull(),
    /** The kind of failure only. */
    problem: text("problem"),
    at: at("at").notNull().defaultNow(),
  },
  (t) => [index("backups_kind_at").on(t.kind, t.at)],
);

/** AUD-2: the last audit entry the alert rules have looked at. One row. */
export const alertState = pgTable(
  "alert_state",
  {
    id: smallint("id").primaryKey().default(1),
    lastAuditId: bigint("last_audit_id", { mode: "number" }).notNull().default(0),
  },
  (t) => [check("alert_state_single_row", sql`${t.id} = 1`)],
);

/** AUD-3: whether the mail server answered the last hourly check. One row. */
export const emailHealth = pgTable(
  "email_health",
  {
    id: smallint("id").primaryKey().default(1),
    ok: boolean("ok").notNull().default(true),
    /** The kind of failure, never a message that could quote an address. */
    problem: text("problem"),
    checkedAt: at("checked_at"),
    lastOkAt: at("last_ok_at"),
  },
  (t) => [check("email_health_single_row", sql`${t.id} = 1`)],
);

/**
 * The app may only add entries (AUD-1): the migration revokes UPDATE and
 * DELETE from the app's role. Old entries are pruned only through the
 * owner's prune_audit_log function (AUD-4). Each entry carries the hash of
 * the one before, so a removed or altered entry shows (plan 5.11).
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    at: at("at").notNull().defaultNow(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    /** How many people's records the action read, for the bulk-viewing alert (AUD-2). */
    records: integer("records").notNull().default(0),
    details: text("details"), // (E) when it holds personal data
    prevHash: text("prev_hash"),
    hash: text("hash"),
  },
  (t) => [index("audit_log_actor_at").on(t.actorId, t.at), index("audit_log_subject").on(t.subjectId, t.at), index("audit_log_at").on(t.at)],
);
