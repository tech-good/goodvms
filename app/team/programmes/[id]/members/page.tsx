import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { addMemberAction, removeMemberAction, saveMemberDays } from "@/actions/members";
import { choosableDays, getMembers } from "@/data/members";
import { getTeamProgramme } from "@/data/programmes";
import type { Weekday } from "@/domain/recurrence";
import { Field, Form, Hidden } from "@/ui/form";
import { DayBoxes, MemberRowControls, type DayLabels, type MemberRowLabels } from "@/ui/programme-rows";
import { PageTitle, Section, TextLink } from "@/ui/page";

// SGN-7, STF-3, PRG-6, PRG-7: a programme's members, the days they come,
// adding and removing them.
export default definePage({ roles: ["admin", "staff", "viewer"] }, async function MembersPage({ caller, params }) {
  const { id } = (await params) as { id: string };
  const programme = /^[0-9a-f-]{36}$/.test(id) ? await getTeamProgramme({ caller }, id) : null;
  const members = programme ? await getMembers({ caller }, id) : null;
  if (!programme || !members) notFound();
  const t = await getTranslations("ProgrammeMembers");
  const tp = await getTranslations("TeamProgrammes");
  const r = await getTranslations("Roster");
  const f = await getTranslations("Fields");
  const c = await getTranslations("Common");
  const manage = caller.role !== "viewer";
  const days = choosableDays(programme);
  const dayNames = (list: Weekday[]) => list.map((d) => tp(`weekdays.${d}`)).join(", ");

  const dayLabels: DayLabels = { legend: t("days"), hint: t("daysHint"), names: Object.fromEntries(days.map((d) => [d, tp(`weekdays.${d}`)])) };
  const rowLabels: MemberRowLabels = { saveDays: t("saveDays"), remove: t("remove"), working: c("working"), days: dayLabels };
  const rowActions = { saveDays: saveMemberDays, remove: removeMemberAction };

  return (
    <>
      <PageTitle lead={programme.memberLimit ? t("countOf", { members: members.length, limit: programme.memberLimit }) : t("count", { members: members.length })}>
        {t("title")}: {programme.title}
      </PageTitle>
      <div className="flex flex-wrap gap-4">
        <TextLink href={`/team/programmes/${programme.id}`}>{programme.title}</TextLink>
      </div>
      <p className="text-muted">{manage ? t("lead") : t("namesOnly")}</p>

      <Section title={t("title")} id="members">
        {members.length ? (
          <ul className="flex flex-col gap-4">
            {members.map((m) => (
              <li key={m.memberId} className="grid gap-4 border-b border-line pb-4 last:border-0 md:grid-cols-[2fr_1fr]">
                <div className="flex flex-col gap-1">
                  <span className="font-semibold">{m.name}</span>
                  {days.length ? <span className="text-sm">{m.days.length ? t("comesOn", { days: dayNames(m.days) }) : t("everyDay")}</span> : null}
                  {m.email ? (
                    <span className="text-sm" dir="ltr">
                      {m.email}
                      {m.phone ? ` · ${m.phone}` : ""}
                    </span>
                  ) : null}
                  {m.emergencyContacts?.length ? <span className="text-sm">{r("emergency", { contacts: m.emergencyContacts.map((x) => `${x.name} ${x.phone}`).join("; ") })}</span> : null}
                  {m.healthNotes ? <span className="text-sm font-medium">{r("health", { notes: m.healthNotes })}</span> : null}
                </div>
                {manage ? (
                  <MemberRowControls
                    programmeId={programme.id}
                    memberId={m.memberId}
                    days={programme.status === "active" ? days : []}
                    chosen={m.days}
                    labels={rowLabels}
                    actions={rowActions}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("empty")}</p>
        )}
      </Section>

      {manage && programme.status === "active" ? (
        <Section title={t("add")} id="add">
          <p className="text-muted">{t("addLead")}</p>
          <Form action={addMemberAction} submit={t("addSubmit")} pendingLabel={c("working")}>
            <Hidden name="programmeId" value={programme.id} />
            <Field name="email" type="email" label={f("email")} inputMode="email" dir="ltr" required />
            {days.length ? <DayBoxes days={days} chosen={[]} labels={dayLabels} /> : null}
          </Form>
        </Section>
      ) : null}
    </>
  );
});
