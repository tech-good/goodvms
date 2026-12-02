"use client";

import type { FormState } from "@/access/define";
import { Field, Form, Hidden, Select } from "./form";

type Action = (state: FormState, data: FormData) => Promise<FormState>;

export type RosterLabels = {
  mark: Record<
    "attended" | "no-show" | "late-cancellation" | "signed-up",
    string
  >;
  markSubmit: string;
  attendance: string;
  adjust: string;
  minutes: string;
  reason: string;
  adjustSubmit: string;
  remove: string;
  working: string;
};

/** HRS-1, HRS-2, SGN-5: one volunteer's attendance, hours and removal. */
export function RosterControls({
  eventId,
  signupId,
  status,
  minutes,
  started,
  labels,
  actions,
}: {
  eventId: string;
  signupId: string;
  status: string;
  minutes: number | null;
  started: boolean;
  labels: RosterLabels;
  actions: { mark: Action; adjust: Action; remove: Action };
}) {
  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      {started ? (
        <Form
          action={actions.mark}
          submit={labels.markSubmit}
          pendingLabel={labels.working}
          inline
          subtle
        >
          <Hidden name="eventId" value={eventId} />
          <Hidden name="signupId" value={signupId} />
          <Select
            name="status"
            label={labels.attendance}
            defaultValue={status}
            options={Object.entries(labels.mark).map(([value, label]) => ({
              value,
              label,
            }))}
          />
        </Form>
      ) : null}
      {status === "attended" ? (
        <details className="w-full max-w-sm text-sm">
          <summary className="cursor-pointer text-accent underline underline-offset-2 md:text-end">
            {labels.adjust}
          </summary>
          <div className="mt-3">
            <Form
              action={actions.adjust}
              submit={labels.adjustSubmit}
              pendingLabel={labels.working}
            >
              <Hidden name="eventId" value={eventId} />
              <Hidden name="signupId" value={signupId} />
              <Field
                name="minutes"
                type="number"
                inputMode="numeric"
                label={labels.minutes}
                defaultValue={String(minutes ?? 0)}
              />
              <Field name="reason" label={labels.reason} required />
            </Form>
          </div>
        </details>
      ) : null}
      <Form
        action={actions.remove}
        submit={labels.remove}
        pendingLabel={labels.working}
        danger
        subtle
      >
        <Hidden name="eventId" value={eventId} />
        <Hidden name="signupId" value={signupId} />
      </Form>
    </div>
  );
}
