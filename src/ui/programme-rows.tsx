"use client";

import type { FormState } from "@/access/define";
import { Checkbox, Field, Form, GroupError, Hidden, Select } from "./form";

// One client component per row of a session's sheet and a programme's
// members, taking plain values, like the event roster's RosterControls.
// Composing each row from Form, Hidden and Field on the server made the
// page's React payload several times larger and its rendering slower
// under load (QLT-3, the load test in tests/perf/).

type Action = (state: FormState, data: FormData) => Promise<FormState>;

export type SessionRowLabels = {
  attendance: string;
  mark: Record<"attended" | "absent" | "unmarked", string>;
  markSubmit: string;
  adjust: string;
  minutes: string;
  reason: string;
  adjustSubmit: string;
  working: string;
};

/** HRS-1, HRS-2: one person's attendance at a session, and their hours. */
export function SessionRowControls({
  programmeId,
  sessionId,
  personId,
  status,
  minutes,
  attendanceId,
  labels,
  actions,
}: {
  programmeId: string;
  sessionId: string;
  personId: string;
  status: "attended" | "absent" | null;
  minutes: number;
  attendanceId: string | null;
  labels: SessionRowLabels;
  actions: { mark: Action; adjust: Action };
}) {
  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      <Form action={actions.mark} submit={labels.markSubmit} pendingLabel={labels.working} inline subtle>
        <Hidden name="programmeId" value={programmeId} />
        <Hidden name="sessionId" value={sessionId} />
        <Hidden name="personId" value={personId} />
        <Select
          name="status"
          label={labels.attendance}
          defaultValue={status ?? "unmarked"}
          options={(["attended", "absent", "unmarked"] as const).map((s) => ({ value: s, label: labels.mark[s] }))}
        />
      </Form>
      {status === "attended" && attendanceId ? (
        <details className="w-full max-w-sm text-sm">
          <summary className="cursor-pointer text-accent underline underline-offset-2 md:text-end">{labels.adjust}</summary>
          <div className="mt-3">
            <Form action={actions.adjust} submit={labels.adjustSubmit} pendingLabel={labels.working}>
              <Hidden name="programmeId" value={programmeId} />
              <Hidden name="sessionId" value={sessionId} />
              <Hidden name="attendanceId" value={attendanceId} />
              <Field name="minutes" type="number" inputMode="numeric" label={labels.minutes} defaultValue={String(minutes)} />
              <Field name="reason" label={labels.reason} required />
            </Form>
          </div>
        </details>
      ) : null}
    </div>
  );
}

export type DayLabels = { legend: string; hint: string; names: Record<string, string> };

/** PRG-7: a weekly programme's days to tick, all ticked when none are chosen. */
export function DayBoxes({ days, chosen, labels }: { days: string[]; chosen: string[]; labels: DayLabels }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="font-medium">{labels.legend}</legend>
      <p className="text-sm text-muted">{labels.hint}</p>
      <GroupError name="days" />
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {days.map((d) => (
          <Checkbox key={d} name="days" value={d} label={labels.names[d]} defaultChecked={!chosen.length || chosen.includes(d)} inGroup />
        ))}
      </div>
    </fieldset>
  );
}

export type MemberRowLabels = { saveDays: string; remove: string; working: string; days: DayLabels };

/** SGN-7, PRG-7: one member's days, and removing them. */
export function MemberRowControls({
  programmeId,
  memberId,
  days,
  chosen,
  labels,
  actions,
}: {
  programmeId: string;
  memberId: string;
  /** The programme's days to choose from; none when it has no choice. */
  days: string[];
  chosen: string[];
  labels: MemberRowLabels;
  actions: { saveDays: Action; remove: Action };
}) {
  return (
    <div className="flex flex-col gap-3">
      {days.length ? (
        <Form action={actions.saveDays} submit={labels.saveDays} pendingLabel={labels.working} subtle>
          <Hidden name="programmeId" value={programmeId} />
          <Hidden name="memberId" value={memberId} />
          <DayBoxes days={days} chosen={chosen} labels={labels.days} />
        </Form>
      ) : null}
      <Form action={actions.remove} submit={labels.remove} pendingLabel={labels.working} danger subtle>
        <Hidden name="programmeId" value={programmeId} />
        <Hidden name="memberId" value={memberId} />
      </Form>
    </div>
  );
}
