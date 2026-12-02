import { describe, expect, test } from "vitest";
import { toInstant, toLocal } from "@/domain/events";
import { occurrences, parseRRule, toRRule, weekdayOf, type Schedule } from "@/domain/recurrence";

describe("PRG-2: recurring schedules", () => {
  test("PRG-2: daily, every N days, ending on a date", () => {
    const s: Schedule = { repeat: "daily", interval: 2, end: { until: "2027-01-09" } };
    expect(occurrences(s, "2027-01-01", "2028-01-01")).toEqual(["2027-01-01", "2027-01-03", "2027-01-05", "2027-01-07", "2027-01-09"]);
    expect(toRRule(s, "2027-01-01")).toBe("FREQ=DAILY;INTERVAL=2;UNTIL=20270109");
  });

  test("PRG-2: weekly on chosen days, ending after a number of sessions", () => {
    const s: Schedule = { repeat: "weekly", interval: 1, days: ["TH", "TU"], end: { count: 5 } };
    // 2027-01-07 is a Thursday: the Tuesday before it isn't a session.
    expect(occurrences(s, "2027-01-07", "2028-01-01")).toEqual(["2027-01-07", "2027-01-12", "2027-01-14", "2027-01-19", "2027-01-21"]);
    expect(toRRule(s, "2027-01-07")).toBe("FREQ=WEEKLY;BYDAY=TU,TH;WKST=MO;COUNT=5");
  });

  test("PRG-2: every other week counts weeks from the first session's", () => {
    const s: Schedule = { repeat: "weekly", interval: 2, days: ["SA"], end: { until: "2027-02-28" } };
    expect(occurrences(s, "2027-01-02", "2028-01-01")).toEqual(["2027-01-02", "2027-01-16", "2027-01-30", "2027-02-13", "2027-02-27"]);
  });

  test("PRG-2: monthly on a date skips months without it", () => {
    const s: Schedule = { repeat: "monthly-date", interval: 1, end: { count: 4 } };
    expect(occurrences(s, "2027-01-31", "2028-12-31")).toEqual(["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31"]);
    expect(toRRule(s, "2027-01-31")).toBe("FREQ=MONTHLY;BYMONTHDAY=31;COUNT=4");
  });

  test("PRG-2: monthly on the second Saturday, or the last", () => {
    expect(weekdayOf("2027-01-09")).toBe("SA");
    const second: Schedule = { repeat: "monthly-weekday", interval: 1, last: false, end: { count: 3 } };
    expect(occurrences(second, "2027-01-09", "2028-01-01")).toEqual(["2027-01-09", "2027-02-13", "2027-03-13"]);
    expect(toRRule(second, "2027-01-09")).toBe("FREQ=MONTHLY;BYDAY=2SA;COUNT=3");

    const last: Schedule = { repeat: "monthly-weekday", interval: 1, last: true, end: { until: "2027-04-30" } };
    expect(occurrences(last, "2027-01-30", "2028-01-01")).toEqual(["2027-01-30", "2027-02-27", "2027-03-27", "2027-04-24"]);
    expect(toRRule(last, "2027-01-30")).toBe("FREQ=MONTHLY;BYDAY=-1SA;UNTIL=20270430");
  });

  test("PRG-2: the fifth weekday is skipped in months without one", () => {
    const fifth: Schedule = { repeat: "monthly-weekday", interval: 1, last: false, end: { count: 3 } };
    // 2027-01-29 is the fifth Friday of January.
    expect(occurrences(fifth, "2027-01-29", "2028-01-01")).toEqual(["2027-01-29", "2027-04-30", "2027-07-30"]);
  });

  test("PRG-2: sessions stop at the horizon, and a one-time programme has one", () => {
    const s: Schedule = { repeat: "weekly", interval: 1, days: ["MO"], end: { count: 100 } };
    expect(occurrences(s, "2027-01-04", "2027-01-31")).toHaveLength(4);
    expect(occurrences({ repeat: "once" }, "2027-01-04", "2027-12-31")).toEqual(["2027-01-04"]);
    expect(toRRule({ repeat: "once" }, "2027-01-04")).toBeNull();
  });

  test("PRG-2: rules read back as the schedule they came from", () => {
    const schedules: [Schedule, string][] = [
      [{ repeat: "daily", interval: 3, end: { count: 9 } }, "2027-01-01"],
      [{ repeat: "weekly", interval: 2, days: ["MO", "WE", "FR"], end: { until: "2027-06-30" } }, "2027-01-04"],
      [{ repeat: "monthly-date", interval: 1, end: { count: 12 } }, "2027-01-15"],
      [{ repeat: "monthly-weekday", interval: 1, last: true, end: { count: 6 } }, "2027-01-30"],
      [{ repeat: "once" }, "2027-01-01"],
    ];
    for (const [s, start] of schedules) expect(parseRRule(toRRule(s, start), start)).toEqual(s);
  });

  test("PRG-2: sessions keep their local time across daylight saving", () => {
    // The UK's clocks go forward on 28 March 2027.
    const s: Schedule = { repeat: "weekly", interval: 1, days: ["SU"], end: { count: 2 } };
    const starts = occurrences(s, "2027-03-21", "2027-12-31").map((d) => toInstant(d, "09:00", "Europe/London"));
    expect(starts.map((i) => i.toISOString())).toEqual(["2027-03-21T09:00:00.000Z", "2027-03-28T08:00:00.000Z"]);
    expect(starts.map((i) => toLocal(i, "Europe/London").time)).toEqual(["09:00", "09:00"]);
  });
});

describe("PRG-4: schedules in words", () => {
  test("PRG-4: each kind of schedule reads plainly", async () => {
    const { describeSchedule } = await import("@/domain/recurrence");
    const at = { startTime: "09:00", endTime: "12:00", timeZone: "Asia/Singapore" };
    expect(describeSchedule({ ...at, startDate: "2027-01-05", schedule: { repeat: "weekly", interval: 1, days: ["TH", "TU"], end: { until: "2027-06-30" } } })).toBe(
      "Every week on Tuesday and Thursday, 09:00–12:00, from 5 January 2027 until 30 June 2027 (Asia/Singapore)",
    );
    expect(describeSchedule({ ...at, startDate: "2027-01-09", schedule: { repeat: "monthly-weekday", interval: 1, last: false, end: { count: 6 } } })).toBe(
      "Every month on the second Saturday, 09:00–12:00, from 9 January 2027, 6 sessions (Asia/Singapore)",
    );
    expect(describeSchedule({ ...at, startDate: "2027-01-01", schedule: { repeat: "daily", interval: 2, end: { count: 3 } } })).toBe(
      "Every 2 days, 09:00–12:00, from 1 January 2027, 3 sessions (Asia/Singapore)",
    );
    expect(describeSchedule({ ...at, startDate: "2027-01-30", schedule: { repeat: "once" } })).toBe("30 January 2027, 09:00–12:00 (Asia/Singapore)");
  });
});
