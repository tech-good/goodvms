import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import {
  endEveryonesSessions,
  invite,
  setRole,
  setSuspended,
  withdrawInvitation,
} from "@/actions/team-admin";
import { listTeam } from "@/data/team";
import { Field, Form, Select } from "@/ui/form";
import { MemberActions } from "@/ui/member-row";
import { PageTitle, Section } from "@/ui/page";

// STF-1 to STF-5, SESS-6: the team, invitations, roles and suspensions.
export default definePage(
  { roles: ["admin"] },
  async function Members({ caller }) {
    const t = await getTranslations("Members");
    const f = await getTranslations("Fields");
    const c = await getTranslations("Common");
    const format = await getFormatter();
    const members = await listTeam({ caller });
    const roles = {
      admin: t("roles.admin"),
      staff: t("roles.staff"),
      viewer: t("roles.viewer"),
    };
    return (
      <>
        <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full border-collapse text-start max-sm:block">
            <thead className="max-sm:hidden">
              <tr className="border-b border-line">
                {[
                  t("name"),
                  t("role"),
                  t("status"),
                  t("lastActive"),
                  t("actions"),
                ].map((h) => (
                  <th
                    key={h}
                    scope="col"
                    className="p-3 text-start font-semibold"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {members.map((m) => (
                <tr
                  key={m.id}
                  className="border-b border-line align-top last:border-0 max-sm:flex max-sm:flex-wrap max-sm:gap-x-3 max-sm:gap-y-1 max-sm:p-4"
                >
                  <td className="p-3 max-sm:w-full max-sm:p-0">
                    <div className="font-medium">{m.fullName}</div>
                    <div className="text-sm text-muted" dir="ltr">
                      {m.email}
                    </div>
                  </td>
                  <td className="p-3 max-sm:p-0 max-sm:text-sm">
                    {roles[m.role]}
                  </td>
                  <td className="p-3 max-sm:p-0 max-sm:text-sm">
                    {t(`statuses.${m.status}`)}
                  </td>
                  <td className="p-3 tabular-nums max-sm:p-0 max-sm:text-sm max-sm:text-muted">
                    <span className="sm:hidden">{t("lastActive")}: </span>
                    {m.lastActiveAt
                      ? format.relativeTime(m.lastActiveAt)
                      : t("never")}
                  </td>
                  <td className="p-3 max-sm:w-full max-sm:p-0 max-sm:pt-3">
                    <MemberActions
                      personId={m.id}
                      role={m.role}
                      status={m.status}
                      isSelf={m.id === caller.personId}
                      actions={{
                        setRole,
                        setSuspended,
                        withdraw: withdrawInvitation,
                      }}
                      labels={{
                        role: t("role"),
                        changeRole: t("changeRole"),
                        suspend: t("suspend"),
                        reactivate: t("reactivate"),
                        cancel: t("cancelInvitation"),
                        working: c("working"),
                        roles,
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <Section title={t("invite")} id="invite">
            <p className="text-muted">{t("inviteLead")}</p>
            <Form
              action={invite}
              submit={t("inviteSubmit")}
              pendingLabel={c("working")}
            >
              <Field name="fullName" label={f("fullName")} required />
              <Field
                name="email"
                type="email"
                label={f("email")}
                inputMode="email"
                dir="ltr"
                required
              />
              <Select
                name="role"
                label={t("role")}
                defaultValue="staff"
                options={Object.entries(roles).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </Form>
          </Section>
          <Section title={t("signOutEveryone")} id="sign-out-everyone">
            <p className="text-muted">{t("signOutEveryoneLead")}</p>
            <Form
              action={endEveryonesSessions}
              submit={t("signOutEveryone")}
              pendingLabel={c("working")}
              danger
            />
          </Section>
        </div>
      </>
    );
  },
);
