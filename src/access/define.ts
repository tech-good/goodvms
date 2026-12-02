import { headers } from "next/headers";
import { notFound, unstable_rethrow } from "next/navigation";
import type { ReactNode } from "react";
import type { z } from "zod";
import { allow, RULES } from "@/auth/rate-limit";
import { getCaller } from "./caller";
import { ForbiddenError, StepUpRequiredError, hasFreshStepUp, hasRole, type Caller, type Role } from "./roles";

// Every page, route handler and server action is declared through one of
// these wrappers (ACC-1). scripts/check-access.mjs fails CI for any that
// isn't. A role-gated wrapper checks the session before the body runs;
// a public one says so on purpose.
//
// Refused pages answer "not found", so they don't reveal that the page
// exists.

type PageProps = { params: Promise<Record<string, string | string[]>>; searchParams: Promise<Record<string, string | string[] | undefined>> };
type Rendered = ReactNode | Promise<ReactNode>;
export type PersonCaller = Extract<Caller, { kind: "person" }>;

export type Gate = { roles: readonly Role[]; stepUp?: boolean };

function admits(caller: Caller, gate: Gate): caller is PersonCaller {
  return hasRole(caller, gate.roles) && (!gate.stepUp || hasFreshStepUp(caller));
}

export function definePage(gate: Gate, page: (props: PageProps & { caller: PersonCaller }) => Rendered) {
  return async function GatedPage(props: PageProps) {
    const caller = await getCaller();
    if (!admits(caller, gate)) notFound();
    return page({ ...props, caller });
  };
}

export function definePublic(page: (props: PageProps & { caller: Caller }) => Rendered) {
  return async function PublicPage(props: PageProps) {
    return page({ ...props, caller: await getCaller() });
  };
}

type RouteContext = { params: Promise<Record<string, string | string[]>> };

export function defineRoute(
  gate: Gate,
  handler: (request: Request, context: RouteContext & { caller: PersonCaller }) => Response | Promise<Response>,
) {
  return async function gatedRoute(request: Request, context: RouteContext) {
    const caller = await getCaller();
    if (!admits(caller, gate)) return new Response("Not found\n", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    return handler(request, { ...context, caller });
  };
}

/** Public routes look the caller up only if they ask, since looking it up counts as activity. */
export function definePublicRoute(
  handler: (request: Request, context: RouteContext & { getCaller: () => Promise<Caller> }) => Response | Promise<Response>,
) {
  return async function publicRoute(request: Request, context: RouteContext) {
    return handler(request, { ...context, getCaller });
  };
}

/** Server actions validate their input before the body sees it. */
export function defineAction<S extends z.ZodType, R>(
  gate: Gate & { input: S },
  action: (input: z.infer<S>, caller: PersonCaller) => Promise<R>,
) {
  return async function gatedAction(input: unknown): Promise<R> {
    const caller = await getCaller();
    if (!hasRole(caller, gate.roles)) throw new ForbiddenError();
    if (gate.stepUp && !hasFreshStepUp(caller)) throw new StepUpRequiredError();
    return action(gate.input.parse(input), caller);
  };
}

export function definePublicAction<S extends z.ZodType, R>(
  options: { input: S },
  action: (input: z.infer<S>, caller: Caller) => Promise<R>,
) {
  return async function publicAction(input: unknown): Promise<R> {
    return action(options.input.parse(input), await getCaller());
  };
}

// ---- form actions -----------------------------------------------------------
//
// Forms post to server actions through useActionState. A form action
// validates its input, then returns a FormState the form displays. Field
// errors, refusals, rate limits and step-up requests all come back as
// state; anything unexpected is thrown and logged.

export type FormState = {
  ok?: boolean;
  message?: string;
  errors?: Record<string, string>;
  /** The form's values, so they survive a failed submission. Never passwords or codes. */
  values?: Record<string, string | string[]>;
  /** SESS-2: the action needs a fresh code first. */
  stepUp?: boolean;
  /** Anything the page shows after success, such as recovery codes. */
  data?: Record<string, unknown>;
};

/** A message for the person, from a flow that can't go on. */
export class UserError extends Error {
  name = "UserError";
}

const SECRET_FIELDS = /password|code|token/i;

export function formValues(formData: FormData): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(formData.keys())) {
    if (key.startsWith("$ACTION")) continue;
    const all = formData.getAll(key).filter((v): v is string => typeof v === "string");
    out[key] = all.length > 1 ? all : (all[0] ?? "");
  }
  return out;
}

function keepable(values: Record<string, string | string[]>) {
  return Object.fromEntries(Object.entries(values).filter(([k]) => !SECRET_FIELDS.test(k)));
}

async function runForm<S extends z.ZodType>(
  schema: S,
  formData: FormData,
  body: (input: z.infer<S>) => Promise<FormState | void>,
): Promise<FormState> {
  const values = formValues(formData);
  const ip = (await headers()).get("x-forwarded-for") ?? "unknown";
  if (!allow(`form:${ip}`, RULES.general)) return { message: "Too many requests. Wait a minute, then try again.", values: keepable(values) };

  const parsed = schema.safeParse(values);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) errors[String(issue.path[0] ?? "form")] ??= issue.message;
    return { errors, values: keepable(values) };
  }
  try {
    return (await body(parsed.data)) ?? { ok: true };
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof UserError || error instanceof ForbiddenError) return { message: error.message, values: keepable(values) };
    if (error instanceof StepUpRequiredError) return { stepUp: true, values: keepable(values) };
    throw error;
  }
}

export function defineFormAction<S extends z.ZodType>(
  gate: Gate & { input: S },
  action: (input: z.infer<S>, caller: PersonCaller) => Promise<FormState | void>,
) {
  return async function gatedFormAction(_previous: FormState, formData: FormData): Promise<FormState> {
    const caller = await getCaller();
    if (!hasRole(caller, gate.roles)) return { message: new ForbiddenError().message };
    if (gate.stepUp && !hasFreshStepUp(caller)) return { stepUp: true, values: keepable(formValues(formData)) };
    return runForm(gate.input, formData, (input) => action(input, caller));
  };
}

export function definePublicFormAction<S extends z.ZodType>(
  options: { input: S },
  action: (input: z.infer<S>, caller: Caller) => Promise<FormState | void>,
) {
  return async function publicFormAction(_previous: FormState, formData: FormData): Promise<FormState> {
    const caller = await getCaller();
    return runForm(options.input, formData, (input) => action(input, caller));
  };
}

/** A form action that receives one uploaded file, such as the logo (BRD-1), and the form's other fields. Gated like defineFormAction. */
export function defineUploadAction(
  gate: Gate & { field: string },
  action: (file: File, caller: PersonCaller, formData: FormData) => Promise<FormState | void>,
) {
  return async function gatedUploadAction(_previous: FormState, formData: FormData): Promise<FormState> {
    const caller = await getCaller();
    if (!hasRole(caller, gate.roles)) return { message: new ForbiddenError().message };
    if (gate.stepUp && !hasFreshStepUp(caller)) return { stepUp: true };
    const file = formData.get(gate.field);
    if (!(file instanceof File) || file.size === 0) return { errors: { [gate.field]: "Choose a file." } };
    try {
      return (await action(file, caller, formData)) ?? { ok: true };
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof UserError || error instanceof ForbiddenError) return { message: error.message };
      throw error;
    }
  };
}
