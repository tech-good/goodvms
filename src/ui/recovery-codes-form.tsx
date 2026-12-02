"use client";

import type { FormState } from "@/access/define";
import { Form } from "./form";
import { RecoveryCodes } from "./recovery-codes";

export function RecoveryCodesForm({
  action,
  labels,
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  labels: { lead: string; submit: string; working: string; codesTitle: string; codesLead: string; codesDone: string };
}) {
  return (
    <Form
      action={action}
      submit={labels.submit}
      pendingLabel={labels.working}
      success={(state) => (
        <RecoveryCodes codes={(state.data?.recoveryCodes as string[]) ?? []} title={labels.codesTitle} lead={labels.codesLead} done={labels.codesDone} href="/team/account" />
      )}
    >
      <p className="text-muted">{labels.lead}</p>
    </Form>
  );
}
