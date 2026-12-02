"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { FormState } from "@/access/define";
import { Checkbox, Field, Form, GroupError, Hidden, Select, TextArea } from "./form";

// PRG-1, PRG-2: a programme's details and schedule, for creating and
// editing. The schedule's fields follow the choice of how it repeats.

const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
const REPEATS = ["once", "daily", "weekly", "monthly-date", "monthly-weekday", "monthly-last-weekday"] as const;

export function ProgrammeForm({
  action,
  submit,
  pendingLabel,
  timeZone,
  programmeId,
  values = {},
}: {
  action: (state: FormState, data: FormData) => Promise<FormState>;
  submit: string;
  pendingLabel: string;
  timeZone: string;
  programmeId?: string;
  /** The saved programme's values, from inputOf(). */
  values?: Record<string, string | string[]>;
}) {
  const t = useTranslations("TeamProgrammes");
  const [repeat, setRepeat] = useState(String(values.repeat ?? "weekly"));
  const [ends, setEnds] = useState(String(values.ends ?? "until"));
  const v = (name: string) => (typeof values[name] === "string" ? (values[name] as string) : undefined);
  const days = Array.isArray(values.days) ? values.days : [];
  const repeats = repeat !== "once";

  return (
    <Form action={action} submit={submit} pendingLabel={pendingLabel}>
      {programmeId ? <Hidden name="programmeId" value={programmeId} /> : null}
      <Field name="title" label={t("fields.title")} required defaultValue={v("title")} />
      <TextArea name="description" label={t("fields.description")} rows={5} defaultValue={v("description")} />
      <Field name="location" label={t("fields.location")} hint={t("fields.locationHint")} required defaultValue={v("location")} />

      <fieldset className="flex flex-col gap-4 rounded-md border border-line p-4">
        <legend className="px-1 font-semibold">{t("schedule")}</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] items-start gap-4">
          <Field name="startDate" type="date" label={t("fields.startDate")} required defaultValue={v("startDate")} />
          <Field name="startTime" type="time" label={t("fields.startTime")} required defaultValue={v("startTime")} />
          <Field name="endTime" type="time" label={t("fields.endTime")} required defaultValue={v("endTime")} />
          <p className="col-span-full -mt-2 text-sm text-muted">
            {t("fields.timeHint", { timeZone })}
            {repeat === "weekly" ? ` ${t("fields.startDateHint")}` : ""}
          </p>
        </div>
        <Select name="repeat" label={t("fields.repeat")} defaultValue={repeat} onChange={setRepeat} options={REPEATS.map((r) => ({ value: r, label: t(`repeats.${r}`) }))} />
        <div hidden={!repeats} className="flex flex-col gap-4">
          <Field name="interval" type="number" inputMode="numeric" label={t("fields.interval")} hint={t("fields.intervalHint")} defaultValue={v("interval") ?? "1"} />
          <fieldset hidden={repeat !== "weekly"} className="flex flex-col gap-2">
            <legend className="font-medium">{t("fields.days")}</legend>
            <GroupError name="days" />
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {WEEKDAYS.map((d) => (
                <Checkbox key={d} name="days" value={d} label={t(`weekdays.${d}`)} defaultChecked={days.includes(d)} inGroup />
              ))}
            </div>
          </fieldset>
          <Select name="ends" label={t("fields.ends")} defaultValue={ends} onChange={setEnds} options={(["until", "count"] as const).map((e) => ({ value: e, label: t(`endsOptions.${e}`) }))} />
          <div hidden={ends !== "until"}>
            <Field name="until" type="date" label={t("fields.until")} defaultValue={v("until")} />
          </div>
          <div hidden={ends !== "count"}>
            <Field name="count" type="number" inputMode="numeric" label={t("fields.count")} defaultValue={v("count")} />
          </div>
        </div>
      </fieldset>

      <Field name="memberLimit" type="number" inputMode="numeric" label={t("fields.memberLimit")} hint={t("fields.memberLimitHint")} defaultValue={v("memberLimit")} />
      <Field name="tags" label={t("fields.tags")} hint={t("fields.tagsHint")} defaultValue={v("tags")} />
      <Select
        name="visibility"
        label={t("fields.visibility")}
        defaultValue={v("visibility") ?? "public"}
        options={[
          { value: "public", label: t("visibility.public") },
          { value: "volunteers", label: t("visibility.volunteers") },
        ]}
      />
      <Select
        name="thankYous"
        label={t("fields.thankYous")}
        hint={t("fields.thankYousHint")}
        defaultValue={v("thankYous") === "off" ? "off" : "send"}
        options={[
          { value: "send", label: t("thankYous.send") },
          { value: "off", label: t("thankYous.off") },
        ]}
      />
      <TextArea name="summary" label={t("fields.summary")} hint={t("fields.summaryHint")} rows={2} defaultValue={v("summary")} />
    </Form>
  );
}
