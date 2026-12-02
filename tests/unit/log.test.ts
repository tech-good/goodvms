import { describe, expect, test } from "vitest";
import { REDACTED, redact } from "@/log";

describe("ENC-7: no personal data in logs", () => {
  test("ENC-7: personal-data fields are redacted at any depth", () => {
    const out = redact({
      personId: "5b0f4c2e",
      email: "amina@example.org",
      person: { full_name: "Amina Yusuf", phone: "+65 8123 4567" },
      list: [{ address: "1 Main St" }],
    });
    expect(JSON.stringify(out)).not.toMatch(/amina|Yusuf|8123|Main St/i);
    expect(out).toMatchObject({ personId: "5b0f4c2e", email: REDACTED });
  });

  test("ENC-7: database errors drop the detail that can quote row values", () => {
    const error = Object.assign(new Error('duplicate key value violates unique constraint "people_email_index_unique"'), {
      code: "23505",
      detail: "Key (email)=(amina@example.org) already exists.",
    });
    const out = JSON.stringify(redact({ error }));
    expect(out).toContain("23505");
    expect(out).not.toContain("amina");
  });
});
