"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useId,
  type ReactNode,
} from "react";
import type { FormState } from "@/access/define";

// Forms post to form actions (src/access/define.ts) and show what comes
// back: a message, field errors, or a request for a fresh code. Every
// field has a visible label, and errors are announced and linked to their
// field (QLT-1).

type Action = (state: FormState, data: FormData) => Promise<FormState>;

const State = createContext<FormState>({});

export function Form({
  action,
  submit,
  pendingLabel,
  children,
  success,
  danger,
  subtle,
  hideSubmit,
  successMessage,
  inline,
}: {
  action: Action;
  submit: string;
  pendingLabel: string;
  children?: ReactNode;
  /** Shown in place of the form once it succeeds. */
  success?: (state: FormState) => ReactNode;
  danger?: boolean;
  /** An outlined button, for small actions repeated down a list. */
  subtle?: boolean;
  /** For a page whose form can't be used now, kept in place so a success state survives a refresh. */
  hideSubmit?: boolean;
  /** Shown in place of the form once it succeeds; for server components, which can't pass `success`. */
  successMessage?: string;
  /** Fields and button on one line, wrapping when there's no room: for short forms repeated down a list. */
  inline?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (state.stepUp)
      router.push(`/team/step-up?next=${encodeURIComponent(pathname)}`);
  }, [state, router, pathname]);

  if (state.ok && success) return <div role="status">{success(state)}</div>;
  if (state.ok && successMessage)
    return (
      <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
        {successMessage}
      </p>
    );

  return (
    <State.Provider value={state}>
      <form
        action={formAction}
        className={
          inline ? "flex flex-wrap items-end gap-2" : "flex flex-col gap-4"
        }
        noValidate
      >
        {state.message ? (
          <p
            role="alert"
            className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-danger"
          >
            {state.message}
          </p>
        ) : null}
        {state.ok && !success ? (
          <p role="status" className="rounded-md bg-ok-soft px-3 py-2">
            {String(state.data?.notice ?? "")}
          </p>
        ) : null}
        {children}
        <div hidden={hideSubmit}>
          <button
            type="submit"
            disabled={pending}
            className={`rounded-md px-4 py-2 font-medium disabled:opacity-60 ${subtle ? `border bg-surface px-3 py-1.5 text-sm ${danger ? "border-danger text-danger" : "border-accent text-accent"}` : danger ? "bg-danger text-paper" : "bg-accent text-accent-ink"}`}
          >
            {pending ? pendingLabel : submit}
          </button>
        </div>
      </form>
    </State.Provider>
  );
}

function useField(name: string) {
  const state = useContext(State);
  const id = useId();
  const error = state.errors?.[name];
  const kept = state.values?.[name];
  return { id, error, kept, errorId: `${id}-error`, hintId: `${id}-hint` };
}

const inputClass =
  "w-full rounded-md border border-line bg-surface px-3 py-2 aria-invalid:border-danger";

export function Field({
  name,
  label,
  hint,
  type = "text",
  required,
  defaultValue,
  autoComplete,
  inputMode,
  dir,
}: {
  name: string;
  label: string;
  hint?: string;
  type?: string;
  required?: boolean;
  defaultValue?: string;
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "numeric" | "url";
  dir?: "ltr" | "auto";
}) {
  const f = useField(name);
  const value = typeof f.kept === "string" ? f.kept : defaultValue;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={f.id} className="font-medium">
        {label}
      </label>
      {hint ? (
        <p id={f.hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      <input
        id={f.id}
        name={name}
        type={type}
        required={required}
        defaultValue={
          type === "password" || type === "file" ? undefined : value
        }
        accept={type === "file" ? "image/png,image/jpeg,image/webp" : undefined}
        autoComplete={autoComplete}
        inputMode={inputMode}
        dir={dir}
        aria-invalid={f.error ? true : undefined}
        aria-describedby={
          [hint ? f.hintId : "", f.error ? f.errorId : ""].join(" ").trim() ||
          undefined
        }
        className={inputClass}
      />
      <FieldError id={f.errorId} error={f.error} />
    </div>
  );
}

export function TextArea({
  name,
  label,
  hint,
  defaultValue,
  rows = 4,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultValue?: string;
  rows?: number;
}) {
  const f = useField(name);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={f.id} className="font-medium">
        {label}
      </label>
      {hint ? (
        <p id={f.hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      <textarea
        id={f.id}
        name={name}
        rows={rows}
        defaultValue={typeof f.kept === "string" ? f.kept : defaultValue}
        aria-invalid={f.error ? true : undefined}
        aria-describedby={
          [hint ? f.hintId : "", f.error ? f.errorId : ""].join(" ").trim() ||
          undefined
        }
        className={inputClass}
      />
      <FieldError id={f.errorId} error={f.error} />
    </div>
  );
}

export function Select({
  name,
  label,
  hint,
  options,
  defaultValue,
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  options: { value: string; label: string }[];
  defaultValue?: string;
  /** For forms that show fields according to the choice, such as a programme's schedule. */
  onChange?: (value: string) => void;
}) {
  const f = useField(name);
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={f.id} className="font-medium">
        {label}
      </label>
      {hint ? (
        <p id={f.hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      <select
        id={f.id}
        name={name}
        defaultValue={typeof f.kept === "string" ? f.kept : defaultValue}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        aria-invalid={f.error ? true : undefined}
        aria-describedby={
          [hint ? f.hintId : "", f.error ? f.errorId : ""].join(" ").trim() ||
          undefined
        }
        className={inputClass}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <FieldError id={f.errorId} error={f.error} />
    </div>
  );
}

export function Checkbox({
  name,
  label,
  value = "on",
  defaultChecked,
  inGroup,
}: {
  name: string;
  label: ReactNode;
  value?: string;
  defaultChecked?: boolean;
  /** One of several boxes with the same name: the group shows the error once (GroupError). */
  inGroup?: boolean;
}) {
  const f = useField(name);
  const kept =
    f.kept === undefined
      ? undefined
      : Array.isArray(f.kept)
        ? f.kept.includes(value)
        : f.kept === value;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <input
          id={f.id}
          name={name}
          type="checkbox"
          value={value}
          defaultChecked={kept ?? defaultChecked}
          aria-invalid={f.error ? true : undefined}
          aria-describedby={f.error ? f.errorId : undefined}
          className="mt-1 size-4"
        />
        <label htmlFor={f.id}>{label}</label>
      </div>
      {inGroup ? null : <FieldError id={f.errorId} error={f.error} />}
    </div>
  );
}

/** The error for a group of checkboxes sharing a name, shown once, such as under a fieldset's legend. */
export function GroupError({ name }: { name: string }) {
  const f = useField(name);
  return <FieldError id={f.errorId} error={f.error} />;
}

export function Hidden({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

function FieldError({ id, error }: { id: string; error?: string }) {
  return error ? (
    <p id={id} className="text-sm font-medium text-danger">
      {error}
    </p>
  ) : null;
}
