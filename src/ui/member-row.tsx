"use client";

import type { FormState } from "@/access/define";
import { Form, Hidden, Select } from "./form";

type Action = (state: FormState, data: FormData) => Promise<FormState>;

/** The changes an admin can make to one team member (STF-1, STF-4). */
export function MemberActions({
  personId,
  role,
  status,
  isSelf,
  actions,
  labels,
}: {
  personId: string;
  role: string;
  status: "invited" | "active" | "suspended";
  isSelf: boolean;
  actions: { setRole: Action; setSuspended: Action; withdraw: Action };
  labels: { role: string; changeRole: string; suspend: string; reactivate: string; cancel: string; working: string; roles: Record<string, string> };
}) {
  if (status === "invited") {
    return (
      <Form action={actions.withdraw} submit={labels.cancel} pendingLabel={labels.working} subtle>
        <Hidden name="personId" value={personId} />
      </Form>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Form action={actions.setRole} submit={labels.changeRole} pendingLabel={labels.working} inline subtle>
        <Hidden name="personId" value={personId} />
        <Select name="role" label={labels.role} defaultValue={role} options={Object.entries(labels.roles).map(([value, label]) => ({ value, label }))} />
      </Form>
      {isSelf ? null : (
        <Form action={actions.setSuspended} submit={status === "suspended" ? labels.reactivate : labels.suspend} pendingLabel={labels.working} danger={status !== "suspended"} subtle>
          <Hidden name="personId" value={personId} />
          <Hidden name="suspended" value={status === "suspended" ? "false" : "true"} />
        </Form>
      )}
    </div>
  );
}
