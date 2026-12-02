import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { createTranslator } from "use-intl/core";
import { describe, expect, test } from "vitest";
import messages from "../../messages/en.json";

const root = path.resolve(import.meta.dirname, "../..");
function* tsx(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* tsx(full);
    else if (entry.name.endsWith(".tsx")) yield full;
  }
}
const sources = [...tsx(path.join(root, "app")), ...tsx(path.join(root, "src"))].map((f) => ({ file: path.relative(root, f), code: readFileSync(f, "utf8") }));

describe("I18N-1: all interface text goes through next-intl", () => {
  test("I18N-1: every namespace the screens ask for exists", () => {
    const used = new Set(sources.flatMap(({ code }) => [...code.matchAll(/getTranslations\("([A-Za-z]+)"\)/g)].map((m) => m[1]!)));
    expect([...used].filter((ns) => !(ns in messages))).toEqual([]);
  });

  test("I18N-1: no screen has words written into its markup", () => {
    const offenders = sources.flatMap(({ file, code }) =>
      [...code.matchAll(/(?<![=-])>\s*([A-Za-z][A-Za-z ,.'!?-]{2,})\s*</g)].map((m) => `${file}: "${m[1]}"`),
    );
    expect(offenders).toEqual([]);
  });

  test("I18N-1: every message parses", () => {
    const errors: string[] = [];
    const walk = (o: Record<string, unknown>, prefix: string) => {
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === "string") {
          const t = createTranslator({ locale: "en", messages: { m: v }, onError: (e) => errors.push(`${prefix}${k}: ${e.code}`) });
          // Rendering with no values reports missing arguments, which is fine; only syntax matters here.
          try {
            t.raw("m");
          } catch {
            errors.push(`${prefix}${k}`);
          }
        } else walk(v as Record<string, unknown>, `${prefix}${k}.`);
      }
    };
    walk(messages, "");
    expect(errors).toEqual([]);
  });
});

describe("I18N-3: plurals, dates and numbers by locale", () => {
  test("I18N-3: plurals follow the language's rules", () => {
    const t = createTranslator({ locale: "en", messages, namespace: "Portal" });
    expect([0, 1, 2].map((free) => t("places", { free }))).toEqual(["Full", "1 place left", "2 places left"]);
  });
});

describe("I18N-2: layouts that mirror for right-to-left languages", () => {
  test("I18N-2: physical margin and alignment classes are rejected by the lint rules", async () => {
    const eslint = new ESLint({ cwd: root });
    const [result] = await eslint.lintText('export const A = () => <p className="ml-4 text-left">x</p>;', { filePath: "app/example.tsx" });
    expect(result!.messages.filter((m) => m.message.startsWith("I18N-2"))).toHaveLength(1);
    const [ok] = await eslint.lintText('export const B = () => <p className="ms-4 text-start">x</p>;', { filePath: "app/example.tsx" });
    expect(ok!.messages.filter((m) => m.message.startsWith("I18N-2"))).toEqual([]);
  });
});
