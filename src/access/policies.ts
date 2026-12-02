import { ForbiddenError, type Caller, type Role } from "./roles";

// Who may do what, checked by the data access layer itself (ACC-2), so a
// route that forgets a check still can't read what it shouldn't.

export const POLICIES = {
  "people.create": ["admin"],
  "people.read": ["admin", "staff"],
  "people.erase": ["admin"],
  "settings.update": ["admin"],
  "team.manage": ["admin"],
  "sessions.end-all": ["admin"],
  "events.manage": ["admin", "staff"],
  "events.read": ["admin", "staff", "viewer"],
  "roster.read": ["admin", "staff", "viewer"],
  "roster.manage": ["admin", "staff"],
  "reports.read": ["admin", "staff", "viewer"],
  "messages.send": ["admin", "staff"],
  "messages.announce": ["admin", "staff"],
  "audit.read": ["admin"],
  "volunteers.read": ["admin", "staff"],
  "volunteers.edit": ["admin", "staff"],
  "volunteers.export": ["admin"],
  "certificates.issue": ["admin", "staff"],
  "certificates.export": ["admin"],
  "feedback.read": ["admin", "staff"],
  "followups.manage": ["admin", "staff"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof POLICIES;

/** The worker and command line may do anything a policy allows. */
export function may(caller: Caller, permission: Permission): boolean {
  if (caller.kind === "system") return true;
  return caller.kind === "person" && (POLICIES[permission] as readonly Role[]).includes(caller.role);
}

export function requirePermission(caller: Caller, permission: Permission): void {
  if (!may(caller, permission)) throw new ForbiddenError();
}
