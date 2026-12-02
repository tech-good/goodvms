// Roles (spec section 3). Admin, Staff and Viewer are team members; SysOp
// runs the server and has no account in the app.

export const ROLES = ["admin", "staff", "viewer", "volunteer"] as const;
export type Role = (typeof ROLES)[number];

export const TEAM_ROLES = ["admin", "staff", "viewer"] as const satisfies readonly Role[];

export type Caller =
  | { kind: "anonymous" }
  | {
      kind: "person";
      personId: string;
      role: Role;
      /** When this session last confirmed a one-time code (SESS-2). */
      steppedUpAt: Date;
      /** Team sessions: when it ends if left idle (SESS-1, SESS-4). */
      idleExpiresAt?: Date | null;
      /** The same, as time left when the request was made. */
      idleRemainingMs?: number | null;
    }
  /** The worker and the command line, acting for the installation. */
  | { kind: "system"; job: string };

export const STEP_UP_MAX_AGE_MS = 15 * 60 * 1000;

export class ForbiddenError extends Error {
  name = "ForbiddenError";
  constructor(message = "You don't have permission to do that.") {
    super(message);
  }
}

export class StepUpRequiredError extends Error {
  name = "StepUpRequiredError";
  constructor() {
    super("Enter a new one-time code to continue.");
  }
}

export function hasRole(caller: Caller, roles: readonly Role[]): caller is Extract<Caller, { kind: "person" }> {
  return caller.kind === "person" && roles.includes(caller.role);
}

export function hasFreshStepUp(caller: Caller, now = Date.now()): boolean {
  return caller.kind === "person" && now - caller.steppedUpAt.getTime() <= STEP_UP_MAX_AGE_MS;
}
