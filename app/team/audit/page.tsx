import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { definePage } from "@/access/define";
import { searchAudit } from "@/data/audit";
import { accountByEmail, namesFor } from "@/data/privacy";
import { PageTitle } from "@/ui/page";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/;
const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v.trim() : "";

// PRV-8: what an account did and reached, and who touched a record.
export default definePage(
  { roles: ["admin"] },
  async function AuditLog({ caller, searchParams }) {
    const q = await searchParams;
    const t = await getTranslations("Audit");
    const format = await getFormatter();
    const email = one(q.account);
    let actorId = UUID.test(one(q.actor)) ? one(q.actor) : undefined;
    let notFound = false;
    if (email && !actorId) {
      actorId = (await accountByEmail({ caller }, email)) ?? undefined;
      notFound = !actorId;
    }
    const subjectId = one(q.record) || undefined;
    const from = ISO.test(one(q.from))
      ? new Date(`${one(q.from)}T00:00:00Z`)
      : undefined;
    const to = ISO.test(one(q.to))
      ? new Date(`${one(q.to)}T23:59:59Z`)
      : undefined;
    const page = Number(one(q.page)) || 1;
    const { entries, hasMore } = notFound
      ? { entries: [], hasMore: false }
      : await searchAudit({ caller }, { actorId, subjectId, from, to, page });
    const names = await namesFor({ caller }, [
      ...entries.map((e) => e.actorId ?? ""),
      ...entries.map((e) => e.subjectId ?? ""),
    ]);
    const who = (id: string | null) =>
      id ? (names.get(id) ?? t("erased")) : t("system");
    // Readable actions; the code stays in the tooltip. Codes like "attendance.no-show" or
    // "team.role.staff" fall back to their family, with the last part as the detail.
    const actions = t.raw("actions") as Record<string, string>;
    const describe = (code: string) => {
      const key = code.replace(/[.-]/g, "_");
      if (actions[key]) return actions[key];
      const cut = code.lastIndexOf(".");
      const family = actions[code.slice(0, cut).replace(/[.-]/g, "_")];
      return family?.includes("{detail}")
        ? family.replace("{detail}", code.slice(cut + 1).replace(/[-_]/g, " "))
        : code;
    };
    const input = "rounded-md border border-line bg-surface px-3 py-2";
    return (
      <>
        <PageTitle lead={t("lead")}>{t("title")}</PageTitle>
        <form
          method="get"
          className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface p-4"
        >
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("account")}</span>
            <input
              name="account"
              type="email"
              defaultValue={email}
              className={input}
              dir="ltr"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("record")}</span>
            <input
              name="record"
              defaultValue={subjectId ?? ""}
              className={input}
              dir="ltr"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("from")}</span>
            <input
              name="from"
              type="date"
              defaultValue={one(q.from)}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t("to")}</span>
            <input
              name="to"
              type="date"
              defaultValue={one(q.to)}
              className={input}
            />
          </label>
          <button
            type="submit"
            className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink"
          >
            {t("show")}
          </button>
        </form>
        {notFound ? <p className="text-danger">{t("noAccount")}</p> : null}
        {entries.length ? (
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="data-table w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line">
                  {[
                    t("when"),
                    t("who"),
                    t("action"),
                    t("subject"),
                    t("records"),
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
              <tbody>
                {entries.map((e) => (
                  <tr
                    key={e.id}
                    className="border-b border-line align-top last:border-0"
                  >
                    <td className="p-3 whitespace-nowrap tabular-nums">
                      {format.dateTime(e.at, {
                        dateStyle: "medium",
                        timeStyle: "medium",
                      })}
                    </td>
                    <td className="p-3">
                      {e.actorId ? (
                        <Link
                          href={`/team/audit?actor=${e.actorId}`}
                          className="text-accent underline-offset-2 hover:underline"
                        >
                          {who(e.actorId)}
                        </Link>
                      ) : (
                        who(null)
                      )}
                    </td>
                    <td className="p-3" title={e.action}>
                      {describe(e.action)}
                    </td>
                    <td className="p-3">
                      {e.subjectId ? (
                        <Link
                          href={`/team/audit?record=${encodeURIComponent(e.subjectId)}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {names.get(e.subjectId) ??
                            // A bulk action records how many people it covered.
                            (e.subjectType === "people" &&
                            /^\d+$/.test(e.subjectId) ? (
                              t("peopleCount", { count: Number(e.subjectId) })
                            ) : (
                              <span className="font-mono">
                                {e.subjectType}:{e.subjectId.slice(0, 8)}
                              </span>
                            ))}
                        </Link>
                      ) : null}
                    </td>
                    <td className="p-3 tabular-nums">{e.records || ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted">{t("none")}</p>
        )}
        {hasMore ? (
          <Link
            href={`/team/audit?${new URLSearchParams({ ...(actorId ? { actor: actorId } : {}), ...(subjectId ? { record: subjectId } : {}), from: one(q.from), to: one(q.to), page: String(page + 1) })}`}
            className="underline underline-offset-2"
          >
            {t("next")}
          </Link>
        ) : null}
      </>
    );
  },
);
