import { getTranslations } from "next-intl/server";
import type { Person } from "@/data/people";
import type { ProfileFields as FieldSettings } from "@/data/schema";
import { Checkbox, Field, TextArea } from "./form";

// The profile fields an organisation collects (VOL-4), for sign-up and for
// a volunteer's own profile. Fields that are off aren't shown at all.

export async function ProfileFields({ fields, skillTags, person, forTeam }: { fields: FieldSettings; skillTags: string[]; person?: Person; forTeam?: boolean }) {
  const t = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const label = (text: string, setting: string) => (setting === "required" ? text : `${text} (${c("optional")})`);
  // The hints speak to the volunteer; the team's form speaks about them.
  const hint = (key: "preferredNameHint" | "healthNotesHint" | "availabilityHint") => t(forTeam ? `${key}Team` : key);
  const contacts = person?.emergencyContacts ?? [];
  return (
    <>
      <Field name="fullName" label={t("fullName")} autoComplete="name" required defaultValue={person?.fullName} />
      {fields.preferredName !== "off" ? (
        <Field name="preferredName" label={label(t("preferredName"), fields.preferredName)} hint={hint("preferredNameHint")} autoComplete="nickname" defaultValue={person?.preferredName ?? undefined} />
      ) : null}
      {fields.phone !== "off" ? (
        <Field name="phone" type="tel" label={label(t("phone"), fields.phone)} hint={t("phoneHint")} autoComplete="tel" inputMode="tel" dir="ltr" defaultValue={person?.phone ?? undefined} />
      ) : null}
      {fields.address !== "off" ? <TextArea name="address" label={label(t("address"), fields.address)} rows={3} defaultValue={person?.address ?? undefined} /> : null}
      {fields.dateOfBirth !== "off" ? (
        <Field name="dateOfBirth" type="date" label={label(t("dateOfBirth"), fields.dateOfBirth)} autoComplete="bday" defaultValue={person?.dateOfBirth ?? undefined} />
      ) : null}
      {fields.emergencyContacts !== "off" ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="font-medium">{label(t("emergencyContacts"), fields.emergencyContacts)}</legend>
          {[1, 2].map((n) => (
            <div key={n} className="grid gap-3 sm:grid-cols-2">
              <Field name={`ec${n}Name`} label={t("contactName", { n })} defaultValue={contacts[n - 1]?.name} />
              <Field name={`ec${n}Phone`} type="tel" label={t("contactPhone", { n })} inputMode="tel" dir="ltr" defaultValue={contacts[n - 1]?.phone} />
            </div>
          ))}
        </fieldset>
      ) : null}
      {fields.healthNotes !== "off" ? (
        <TextArea name="healthNotes" label={label(t("healthNotes"), fields.healthNotes)} hint={hint("healthNotesHint")} defaultValue={person?.healthNotes ?? undefined} />
      ) : null}
      {fields.languagesSpoken !== "off" ? (
        <Field name="languagesSpoken" label={label(t("languagesSpoken"), fields.languagesSpoken)} hint={t("languagesSpokenHint")} defaultValue={person?.languagesSpoken.join(", ")} />
      ) : null}
      {fields.availability !== "off" ? (
        <Field name="availability" label={label(t("availability"), fields.availability)} hint={hint("availabilityHint")} defaultValue={person?.availability ?? undefined} />
      ) : null}
      {fields.skills !== "off" && skillTags.length ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">{label(t("skills"), fields.skills)}</legend>
          {skillTags.map((tag) => (
            <Checkbox key={tag} name="skills" value={tag} label={tag} defaultChecked={person?.skills.includes(tag)} />
          ))}
        </fieldset>
      ) : null}
    </>
  );
}
