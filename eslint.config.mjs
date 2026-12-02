import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// ACC-8: only parameterised queries. Drizzle's sql`` tag sends every
// interpolated value as a parameter; these selectors catch the ways
// around it.
const stringBuiltSql = [
  {
    selector: "MemberExpression[object.name='sql'][property.name='raw']",
    message: "ACC-8: sql.raw() builds SQL from strings. Use sql`` with parameters.",
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(query|execute|unsafe)$/] > TemplateLiteral[expressions.length>0]",
    message: "ACC-8: pass values as query parameters, not inside a template string.",
  },
  {
    selector:
      "CallExpression[callee.property.name=/^(query|execute|unsafe)$/] > BinaryExpression[operator='+']",
    message: "ACC-8: pass values as query parameters, not by joining strings.",
  },
];

// I18N-2: layouts mirror for right-to-left languages only if they use
// logical utilities (ms-, pe-, start-, text-start) rather than physical ones.
const physicalClasses = {
  selector:
    "JSXAttribute[name.name='className'] Literal[value=/(^|\\s)-?(ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|text-left|text-right|float-left|float-right)(-|\\s|$)/]",
  message: "I18N-2: use logical utilities (ms-, me-, ps-, pe-, start-, end-, text-start, text-end), so layouts mirror for right-to-left languages.",
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "no-restricted-syntax": ["error", ...stringBuiltSql, physicalClasses],
      // The database is reached only through the data access layer (ACC-2).
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["pg", "drizzle-orm/node-postgres", "@/data/db"],
              message: "ACC-2: reach the database through src/data, which checks the caller's role.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/data/**", "src/cli/**", "src/worker/**", "tests/**"],
    rules: { "no-restricted-imports": "off" },
  },
  globalIgnores([".next/**", "dist/**", "node_modules/**", "next-env.d.ts", "tests/fixtures/**"]),
]);
