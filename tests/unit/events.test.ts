import { describe, expect, test } from "vitest";
import { describeTime, eventPath, slugify, summaryOf, toInstant, toLocal } from "@/domain/events";

describe("EVT-1: times in the organisation's time zone", () => {
  test("EVT-1: local times become the right instants, across daylight saving", () => {
    expect(toInstant("2026-11-07", "09:00", "Asia/Singapore").toISOString()).toBe("2026-11-07T01:00:00.000Z");
    // London: summer time ends on 25 October 2026.
    expect(toInstant("2026-10-24", "09:00", "Europe/London").toISOString()).toBe("2026-10-24T08:00:00.000Z");
    expect(toInstant("2026-10-26", "09:00", "Europe/London").toISOString()).toBe("2026-10-26T09:00:00.000Z");
    expect(toLocal(new Date("2026-10-24T08:00:00Z"), "Europe/London")).toEqual({ date: "2026-10-24", time: "09:00" });
  });

  test("EVT-4: emails give the time with its time zone", () => {
    expect(describeTime(new Date("2026-11-07T01:00:00Z"), new Date("2026-11-07T04:00:00Z"), "Asia/Singapore")).toBe(
      "Saturday, 7 November 2026, 09:00–12:00 (Asia/Singapore)",
    );
  });
});

describe("PUB-12: readable URLs", () => {
  test("PUB-12: the name part is lower-case ASCII words", () => {
    expect(slugify("Saturday Food Distribution!")).toBe("saturday-food-distribution");
    expect(slugify("Café & Crèche: Mañana")).toBe("cafe-creche-manana");
    expect(slugify("清洁海滩")).toBe("event");
    expect(slugify("a".repeat(100))).toHaveLength(60);
    expect(eventPath({ id: "5b0f4c2e-8a51-4d7e-9a43-0c2f3e6b9d11", title: "Beach clean-up" })).toBe("/events/5b0f4c2e-8a51-4d7e-9a43-0c2f3e6b9d11/beach-clean-up");
  });
});

describe("PUB-8: descriptions for search engines", () => {
  test("PUB-8: staff's own summary wins; otherwise the description's start, cut at a word", () => {
    expect(summaryOf({ summary: "Help us feed families.", description: "x" })).toBe("Help us feed families.");
    const long = "Pack and hand out groceries to families at the harbour hall. ".repeat(5);
    const cut = summaryOf({ summary: null, description: long });
    expect(cut.length).toBeLessThanOrEqual(155);
    expect(cut.endsWith("…")).toBe(true);
    expect(cut).not.toMatch(/\s…$/);
  });
});
