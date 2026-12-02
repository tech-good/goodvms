# GoodVMS: rules for contributors and their tools

Read by people and by coding assistants.

GoodVMS keeps these principles; a change shouldn't break them:

- **The organisation owns its data.** One organisation per
  installation, on its own server; no telemetry, analytics, tracking,
  external fonts or scripts, and no requests to addresses users supply.
- **Personal data is encrypted** by the application before it reaches
  the database, and backups with their own key. Keys never enter the
  repository.
- **Secure by default:** every route and action needs a permission,
  checked again next to the data; no default accounts or passwords; the
  team signs in with two factors.
- **Collect only what's needed:** optional fields can be turned off,
  retention is enforced, and erasure is real.
- **Neutral by design:** no country's formats or rules assumed.
- **Everyone can use it,** with a keyboard or a screen reader, on a
  phone or a desktop.

- Every test names the requirement IDs it checks (`ENC-2: ...`), from
  the specification GoodVMS was built to.
- Every page, route and server action goes through a wrapper in
  `src/access/define.ts`; `npm run check:access` enforces it.
- Only `src/data/` touches the database, and each function there checks
  the caller's permission itself.
- Personal-data columns are encrypted with the owner's data key
  (`src/crypto/envelope.ts`); new ones go into the ENC-8 plaintext scan's
  seed data in `tests/integration/database.test.ts`.
- Migrations: change `src/data/schema.ts`, then `npm run db:generate`.
  Grants for new tables come from the default privileges; an append-only
  table revokes UPDATE and DELETE in its own migration.
- Adding packages: write the lockfile with a current npm (`npx npm@12
  install ...`): npm 10 and 11 drop the `libc` fields Dependabot's
  lockfiles carry, and npm 10's arborist can crash ("edgesOut"). Then
  confirm a clean `npm ci` with npm 10.
- TypeScript is two packages. `tsc` (the type check, and `next build`'s)
  is TypeScript 7, installed as `@typescript/native`; the name
  `typescript` is TypeScript 6's compatibility package, because
  typescript-eslint needs a TypeScript API and 7.0 has none. Drop the
  alias once typescript-eslint supports TypeScript 7.
- Forms use `defineFormAction` and `src/ui/form.tsx`. A form whose action
  sets a cookie refreshes the page; keep the page's structure the same
  before and after (render the same `Form` in the same place), or React
  remounts it and its success state, such as recovery codes, is lost.
- Email templates render strictly: an ICU message that doesn't parse
  throws. ICU option names can't contain hyphens, so templates use
  underscores; `render` converts the values of `kind`, `change` and
  `role`.
- Audit entries go through `appendAudit`, which chains their hashes;
  pass `records` for actions that read people's data, for the bulk
  viewing alert.
- Rate limits apply in tests too: end-to-end tests get their own client
  address and email addresses from `tests/e2e/support.ts`.
- Releases: bump `package.json`'s version, add a `CHANGELOG.md` section
  with a "Security fixes" heading, and tag `v<version>`. Run the load
  test (`tests/perf/`) and the core journeys in Firefox and WebKit (CI
  runs Chrome only; the README has the command) first.
- After changing a screen, retake the user guide's screenshots
  (`npm run guide:screenshots`, after a build) and update the step's
  text in `docs/guide/` if its wording changed.
- Before committing: `npm run lint && npm run typecheck && npm run
  check:access && npm test`, and `npm run test:integration` with
  `npm run db:test:up` running. For screen changes, also `npm run build
  && npm run test:e2e -- --project=desktop --project=phone` (set
  `CHROME_PATH` to an installed Chrome if Playwright's own browsers
  aren't installed).
