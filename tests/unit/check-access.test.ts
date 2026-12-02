import path from "node:path";
import { describe, expect, test } from "vitest";
import { checkProject, checkSource } from "../../scripts/check-access.mjs";

const check = (file: string, source: string): string[] => checkSource(file, source) as string[];

describe("ACC-1: the CI check for access wrappers", () => {
  test("ACC-1: pages must use definePage or definePublic", () => {
    expect(check("app/x/page.tsx", "export default definePage({ roles: ['admin'] }, () => null)")).toEqual([]);
    expect(check("app/page.tsx", "export default definePublic(async function Home() {})")).toEqual([]);
    expect(check("app/x/page.tsx", "export default async function Page() { return null }")).toHaveLength(1);
    expect(check("app/x/page.tsx", "// export default definePage(\nexport default function P() {}")).toHaveLength(1);
  });

  test("ACC-1: each route handler method must use a wrapper", () => {
    expect(check("app/api/x/route.ts", "export const GET = definePublicRoute(async () => new Response())")).toEqual([]);
    expect(check("app/api/x/route.ts", "export const dynamic = 'force-dynamic';\nexport const POST = defineRoute({ roles: ['staff'] }, h)")).toEqual([]);
    expect(check("app/api/x/route.ts", "export async function GET() {}")).toHaveLength(1);
    expect(check("app/api/x/route.ts", "export const DELETE = handler")).toHaveLength(1);
    expect(check("app/api/x/route.ts", "export { GET } from './other'")).toHaveLength(1);
  });

  test("ACC-1: every server action must use defineAction or definePublicAction", () => {
    const ok = `"use server";\nexport type Input = {};\nexport const save = defineAction({ roles: ["staff"], input }, async () => {});`;
    expect(check("src/domain/events/actions.ts", ok)).toEqual([]);
    expect(check("src/a.ts", `'use server'\nexport async function save() {}`)).toHaveLength(1);
    expect(check("src/a.ts", `"use server";\nexport const save = async () => {}`)).toHaveLength(1);
    expect(check("src/a.ts", `"use server";\nexport default async function save() {}`)).toHaveLength(1);
    expect(check("src/a.ts", `export async function notAnAction() {}`)).toEqual([]);
  });

  test("ACC-1: layouts render for every child route and may not read data", () => {
    expect(check("app/layout.tsx", `import { getPerson } from "@/data/people";`)).toHaveLength(1);
    expect(check("app/layout.tsx", `import { getLocale } from "next-intl/server";`)).toEqual([]);
    expect(check("app/layout.tsx", `import { organisationName } from "@/data/public";`)).toEqual([]);
    expect(check("app/layout.tsx", `import { getDb } from "@/data/db";`)).toHaveLength(1);
  });

  test("ACC-1: this project passes its own check", () => {
    expect(checkProject(path.resolve(import.meta.dirname, "../.."))).toEqual([]);
  });
});
