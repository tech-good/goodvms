import { describe, expect, test } from "vitest";
import { DESIGNS, renderCertificates, SAMPLE, wording } from "@/certificates/pdf";
import { newCertificateNumber } from "@/data/certificates";

const style = { organisation: "Harbour Food Bank", accent: "#1f6f5c", signatory: { name: "Rosa Mendes", title: "Volunteer Manager" } };
const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;

describe("CRT-4, CRT-10: certificate PDFs", () => {
  test("CRT-10: each of the three designs draws a one-page PDF, with or without verification", async () => {
    for (const design of DESIGNS) {
      const pdf = await renderCertificates([SAMPLE], { ...style, design, verifyUrl: (n) => `https://v.example.org/verify/${n}` });
      expect(pdf.subarray(0, 5).toString(), design).toBe("%PDF-");
      expect(pages(pdf), design).toBe(1);
      expect(pdf.toString("latin1"), design).toContain("Amina Yusuf");
    }
    expect(pages(await renderCertificates([SAMPLE], { ...style, design: "modern" }))).toBe(1);
  });

  test("CRT-9: a batch has a page per certificate", async () => {
    const pdf = await renderCertificates([SAMPLE, { ...SAMPLE, name: "Kofi Mensah" }, { ...SAMPLE, name: "Lena Okafor" }], { ...style, design: "classic" });
    expect(pages(pdf)).toBe(3);
  });

  test("CRT-4: the wording names the event and its date and hours, or the programme's dates, sessions and hours", () => {
    expect(wording(SAMPLE)).toMatchObject({ what: "for volunteering at Saturday food distribution", when: "on 28 November 2026, giving 3 hours" });
    const programme = wording({ ...SAMPLE, kind: "programme", activity: "Befriending", from: "2026-09-01", to: "2026-11-27", minutes: 90, sessions: 1 });
    expect(programme).toMatchObject({ what: "for volunteering with Befriending", when: "from 1 September 2026 to 27 November 2026: 1 session, 1.5 hours" });
  });

  test("CRT-7: certificate numbers carry 128 random bits, as 26 base-32 characters", () => {
    const numbers = new Set(Array.from({ length: 2000 }, newCertificateNumber));
    expect(numbers.size).toBe(2000);
    for (const n of numbers) expect(n).toMatch(/^[A-Z2-7]{26}$/);
  });
});

describe("DEMO-4: a demo's certificates", () => {
  test("DEMO-4: carry [DEMO] in their title, and a watermark that makes the page differ", async () => {
    const plain = await renderCertificates([SAMPLE], { ...style, design: "classic" });
    process.env.VMS_DEMO = "1";
    try {
      const demo = await renderCertificates([SAMPLE], { ...style, design: "classic" });
      expect(demo.toString("latin1")).toContain("[DEMO]");
      expect(demo.length).toBeGreaterThan(plain.length);
    } finally {
      delete process.env.VMS_DEMO;
    }
    expect(plain.toString("latin1")).not.toContain("[DEMO]");
  });
});
