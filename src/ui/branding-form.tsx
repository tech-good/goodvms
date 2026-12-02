"use client";

import type { FormState } from "@/access/define";
import { Field, Form } from "./form";

type Action = (s: FormState, d: FormData) => Promise<FormState>;

/** BRD-1: the logo upload. */
export function LogoForm({ upload, labels }: { upload: Action; labels: { logo: string; hint: string; submit: string; working: string } }) {
  return (
    <Form action={upload} submit={labels.submit} pendingLabel={labels.working}>
      <Field name="logo" type="file" label={labels.logo} hint={labels.hint} />
    </Form>
  );
}
