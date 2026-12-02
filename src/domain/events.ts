import { TZDate } from "@date-fns/tz";

// Pure helpers for events: times in the organisation's time zone, readable
// URLs (PUB-12) and search descriptions (PUB-8).

/** The instant a local date and time in a time zone stand for. */
export function toInstant(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [h, min] = time.split(":").map(Number) as [number, number];
  return new Date(new TZDate(y, m - 1, d, h, min, timeZone).getTime());
}

/** The local date (YYYY-MM-DD) and time (HH:MM) of an instant in a time zone. */
export function toLocal(instant: Date, timeZone: string): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** "saturday-food-distribution": lower-case ASCII words. Titles in other scripts fall back to "event". */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "event";
}

export function eventPath(event: { id: string; title: string }): string {
  return `/events/${event.id}/${slugify(event.title)}`;
}

/** The summary search engines show: the staff's own, or the description's start, cut at a word. */
export function summaryOf(event: { summary: string | null; description: string }, max = 155): string {
  if (event.summary?.trim()) return event.summary.trim();
  const text = event.description.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 30)).replace(/[,.;:]$/, "") + "…";
}

/** "Saturday 7 November 2026, 09:00–12:00 (Asia/Singapore)", for emails. */
/** The day alone, such as "Saturday 28 November 2026", in the event's time zone. */
export function describeDay(at: Date, timeZone: string, locale = "en-GB"): string {
  return new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(at);
}

export function describeTime(startsAt: Date, endsAt: Date, timeZone: string, locale = "en-GB"): string {
  const day = new Intl.DateTimeFormat(locale, { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(startsAt);
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${day}, ${time.format(startsAt)}–${time.format(endsAt)} (${timeZone})`;
}

/** HRS-2: an attendance's hours, in minutes: the event's or session's length. */
export const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60_000);
