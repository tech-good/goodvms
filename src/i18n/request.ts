import { getRequestConfig } from "next-intl/server";
import { organisationTimeZone } from "@/data/public";
import { isValidTimeZone } from "@/domain/events";

// English only in the MVP (I18N-1). Every string still goes through
// next-intl, so adding a language needs messages, not code changes.
// Dates and times follow the organisation's time zone (I18N-3), not the
// server's; events give their own where they differ.

export const DEFAULT_LOCALE = "en";
// Dates read "5 Dec 2026" and times "09:00", as the schedules and emails
// (src/domain) already write them, rather than in US style.
const FORMAT_LOCALE = "en-GB";

export default getRequestConfig(async () => {
  const timeZone = await organisationTimeZone().catch(() => "UTC");
  return {
    locale: FORMAT_LOCALE,
    timeZone: isValidTimeZone(timeZone) ? timeZone : "UTC",
    messages: (await import(`../../messages/${DEFAULT_LOCALE}.json`)).default,
  };
});
