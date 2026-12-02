import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, test } from "vitest";

const eslint = new ESLint({ cwd: path.resolve(import.meta.dirname, "../..") });

async function messages(code: string) {
  const [result] = await eslint.lintText(code, { filePath: "src/data/example.ts" });
  return result!.messages.filter((m) => m.ruleId === "no-restricted-syntax").map((m) => m.message);
}

describe("ACC-8: only parameterised queries", () => {
  test("ACC-8: drizzle's sql`` tag with values is allowed", async () => {
    expect(await messages("declare const sql: any, db: any, id: string;\ndb.execute(sql`select * from people where id = ${id}`);")).toEqual([]);
  });

  test("ACC-8: sql.raw() is rejected", async () => {
    expect(await messages("declare const sql: any, name: string;\nsql.raw(name);")).toEqual([
      expect.stringContaining("ACC-8"),
    ]);
  });

  test("ACC-8: SQL built from template strings or joined strings is rejected", async () => {
    const template = await messages("declare const pool: any, id: string;\npool.query(`select * from people where id = '${id}'`);");
    const joined = await messages("declare const pool: any, id: string;\npool.query(\"select * from people where id = '\" + id + \"'\");");
    expect(template).toEqual([expect.stringContaining("ACC-8")]);
    expect(joined).toEqual([expect.stringContaining("ACC-8")]);
  });
});
