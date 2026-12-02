"use client";

import type { FormState } from "@/access/define";
import { Field, Form } from "./form";
import { RecoveryCodes } from "./recovery-codes";

// Setting up an authenticator app (AUTH-3): the QR code, the key for
// typing in by hand, and the first code. Once confirmed, the recovery codes
// replace the form (AUTH-7).

export type EnrolLabels = {
  step1: string;
  manual: string;
  step2: string;
  code: string;
  submit: string;
  working: string;
  expired: string;
  codesTitle: string;
  codesLead: string;
  codesDone: string;
};

export function EnrolForm({
  action,
  qr,
  secret,
  labels,
  doneHref,
  codes = true,
  doneMessage,
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  qr: string | null;
  secret: string | null;
  labels: EnrolLabels;
  doneHref: string;
  codes?: boolean;
  /** Shown after success when there are no recovery codes to show. */
  doneMessage?: string;
}) {
  return (
    <Form
      action={action}
      submit={labels.submit}
      pendingLabel={labels.working}
      hideSubmit={!qr}
      success={(state) =>
        codes ? (
          <RecoveryCodes
            codes={(state.data?.recoveryCodes as string[]) ?? []}
            title={labels.codesTitle}
            lead={labels.codesLead}
            done={labels.codesDone}
            href={doneHref}
          />
        ) : (
          <p className="rounded-md bg-ok-soft px-3 py-2">{doneMessage}</p>
        )
      }
    >
      {qr && secret ? (
        <>
          <ol className="flex list-decimal flex-col gap-4 ps-5">
            {/* The list item keeps its number; the layout goes on a div inside it. */}
            <li>
              <div className="flex flex-col gap-2">
                <span>{labels.step1}</span>
                {/* eslint-disable-next-line @next/next/no-img-element -- a data: URI drawn on the server */}
                <img src={qr} alt="" width={200} height={200} className="rounded-md bg-white p-2" />
                <span className="text-sm text-muted">{labels.manual}</span>
                <code className="font-mono text-lg tracking-wider" dir="ltr">
                  {secret}
                </code>
              </div>
            </li>
            <li>{labels.step2}</li>
          </ol>
          <Field name="code" label={labels.code} autoComplete="one-time-code" inputMode="numeric" dir="ltr" required />
        </>
      ) : (
        <p>{labels.expired}</p>
      )}
    </Form>
  );
}
