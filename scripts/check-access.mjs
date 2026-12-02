#!/usr/bin/env node
// ACC-1: every page, route handler and server action must be declared
// through an access wrapper from src/access/define.ts, either role-gated or
// explicitly public. Run in CI; exits 1 and lists each file at fault.
//
// The check reads source text, so keep declarations in the plain forms:
//   export default definePage({ roles: [...] }, ...)   or definePublic(...)
//   export const GET = defineRoute({ roles: [...] }, ...)  or definePublicRoute(...)
//   export const save = defineAction({ roles: [...], input }, ...)  or definePublicAction(...),
//   or defineFormAction / definePublicFormAction for forms
// Layouts and other special files render for every child route, so they
// may read only @/data/public, which holds no personal data.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const SHELL_FILES = ["layout", "template", "loading", "error", "global-error", "not-found", "default", "forbidden", "unauthorized"];
const CODE = /\.(t|j)sx?$/;

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function hasUseServerDirective(source) {
  return /^\s*(['"])use server\1;?/.test(stripComments(source));
}

/** Returns the problems in one file; `file` is relative to the project. */
export function checkSource(file, source) {
  const code = stripComments(source);
  const base = path.basename(file).replace(CODE, "");
  const inApp = file.split(path.sep).join("/").startsWith("app/");
  const problems = [];

  if (inApp && base === "page") {
    if (!/export\s+default\s+(definePage|definePublic)\s*\(/.test(code)) {
      problems.push("a page must be `export default definePage(...)` or `export default definePublic(...)`");
    }
  }

  if (inApp && base === "route") {
    const exported = [...code.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var)\s+([A-Z]+)\b/g)].map((m) => m[1]);
    for (const method of exported.filter((m) => HTTP_METHODS.includes(m))) {
      const gated = new RegExp(`export\\s+const\\s+${method}\\s*=\\s*(defineRoute|definePublicRoute)\\s*\\(`);
      if (!gated.test(code)) problems.push(`${method} must be \`export const ${method} = defineRoute(...)\` or definePublicRoute(...)`);
    }
    if (/export\s*\{/.test(code)) problems.push("route handlers can't be re-exported; declare each with a wrapper");
  }

  if (inApp && SHELL_FILES.includes(base) && /from\s+["']@\/data(?!\/public["'])(\/|["'])/.test(code)) {
    problems.push(`a ${base} renders for every child route and may import only @/data/public`);
  }

  if (hasUseServerDirective(source)) {
    for (const m of code.matchAll(/export\s+(default\s+)?(async\s+)?(function|const|let|var|class)?\s*([A-Za-z_$][\w$]*)?/g)) {
      const [whole, isDefault, , kind, name] = m;
      if (isDefault) {
        problems.push("server actions can't be default exports; use `export const name = defineAction(...)`");
        continue;
      }
      if (!kind && (name === "type" || name === "interface")) continue;
      if (kind !== "const") {
        problems.push(`server action ${name ?? "(unnamed)"} must be \`export const ${name ?? "name"} = defineAction(...)\``);
        continue;
      }
      const rest = code.slice(m.index + whole.length);
      if (!/^\s*=\s*(defineAction|definePublicAction|defineFormAction|definePublicFormAction|defineUploadAction)\s*\(/.test(rest)) {
        problems.push(`server action ${name} must be declared with defineAction, defineFormAction or their public forms`);
      }
    }
    if (/export\s*\{/.test(code)) problems.push("server actions can't be re-exported; declare each with a wrapper");
  }

  return problems;
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (CODE.test(entry.name)) yield full;
  }
}

export function checkProject(root) {
  const results = [];
  for (const top of ["app", "src"]) {
    let files;
    try {
      files = [...walk(path.join(root, top))];
    } catch {
      continue;
    }
    for (const full of files) {
      const file = path.relative(root, full);
      const problems = checkSource(file, readFileSync(full, "utf8"));
      if (problems.length) results.push({ file, problems });
    }
  }
  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const results = checkProject(root);
  for (const { file, problems } of results) {
    for (const p of problems) console.error(`${file}: ${p}`);
  }
  if (results.length) {
    console.error(`\nACC-1: ${results.length} file(s) declare routes or actions without an access wrapper.`);
    process.exit(1);
  }
  console.log("ACC-1: every page, route and server action uses an access wrapper.");
}
