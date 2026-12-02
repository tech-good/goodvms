"use client";

import type { FormState } from "@/access/define";
import { Form } from "./form";

/** ACC-7: a fresh code first, then a link to download the export. */
export function ExportForm({
  action,
  labels,
  href = "/team/volunteers/export",
}: {
  action: (s: FormState, d: FormData) => Promise<FormState>;
  labels: { prepare: string; ready: string; download: string; working: string };
  /** What to download once the code is fresh. */
  href?: string;
}) {
  return (
    <Form
      action={action}
      submit={labels.prepare}
      pendingLabel={labels.working}
      success={() => (
        <p className="flex flex-wrap items-center gap-3">
          <span>{labels.ready}</span>
          <a href={href} download className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink">
            {labels.download}
          </a>
        </p>
      )}
    />
  );
}
