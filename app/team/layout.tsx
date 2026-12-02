import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { getCaller } from "@/access/caller";
import { emailIsHealthy } from "@/data/public";
import { TEAM_ROLES } from "@/access/roles";
import { keepSessionAlive } from "@/actions/team-auth";
import { signOut } from "@/actions/volunteer";
import { Form } from "@/ui/form";
import { HideOn } from "@/ui/hide-on";
import { IdleWarning } from "@/ui/idle-warning";

// Navigation and the idle warning for signed-in team members. Each page
// checks access itself; this layout only decides what to show.
export default async function TeamLayout({ children }: { children: ReactNode }) {
  const caller = await getCaller();
  const team = caller.kind === "person" && (TEAM_ROLES as readonly string[]).includes(caller.role) ? caller : null;

  // The same structure whether or not anyone is signed in, so a form that
  // signs someone in keeps its state, such as recovery codes to show.
  return (
    <div className="flex flex-col gap-8">
      {/* Not while setting up an authenticator: the recovery codes must be saved first. */}
      {team ? (
        <HideOn paths={["/team/enrol"]}>
          <TeamNav role={team.role} />
        </HideOn>
      ) : null}
      {team ? <EmailBanner admin={team.role === "admin"} /> : null}
      {children}
      {team?.idleRemainingMs ? <Idle remainingMs={team.idleRemainingMs} /> : null}
    </div>
  );
}

async function TeamNav({ role }: { role: string }) {
  const t = await getTranslations("Team");
  const v = await getTranslations("Volunteers");
  const a = await getTranslations("Audit");
  const c = await getTranslations("Common");
  const links = [
    { href: "/team", label: t("home") },
    { href: "/team/events", label: t("events") },
    { href: "/team/programmes", label: t("programmes") },
    ...(role !== "viewer" ? [{ href: "/team/volunteers", label: v("nav") }] : []),
    ...(role !== "viewer" ? [{ href: "/team/follow-up", label: t("followUp") }] : []),
    { href: "/team/reports", label: t("reports") },
    ...(role !== "viewer" ? [{ href: "/team/announcements", label: t("announcements") }] : []),
    ...(role === "admin"
      ? [
          { href: "/team/members", label: t("members") },
          { href: "/team/settings", label: t("settings") },
          { href: "/team/audit", label: a("nav") },
        ]
      : []),
    { href: "/team/account", label: t("account") },
  ];
  return (
    <nav aria-label={t("nav")} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line pb-3">
      {links.map((l) => (
        <Link key={l.href} href={l.href} className="font-medium text-accent underline-offset-2 hover:underline">
          {l.label}
        </Link>
      ))}
      <div className="ms-auto">
        <Form action={signOut} submit={c("signOut")} pendingLabel={c("working")} />
      </div>
    </nav>
  );
}

async function Idle({ remainingMs }: { remainingMs: number }) {
  const i = await getTranslations("Idle");
  return <IdleWarning remainingMs={remainingMs} keepAlive={keepSessionAlive} labels={{ title: i("title"), body: i("body"), keep: i("keep") }} />;
}

/** AUD-3: while email isn't being delivered, every team member sees it. */
async function EmailBanner({ admin }: { admin: boolean }) {
  if (await emailIsHealthy()) return null;
  const t = await getTranslations("Team");
  return (
    <p role="alert" className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-danger">
      <span className="font-semibold">{t("emailDown")}</span>
      {admin ? ` ${t("emailDownAdmin")}` : null}
    </p>
  );
}
