# GoodVMS

Open-source volunteer management for charities and non-profits, which
each organisation runs on its own server. Volunteers find events and
regular programmes on the organisation's portal and sign up; staff run
the day, record hours and say thank you. Every piece of personal data is
encrypted before it reaches the database.

Maintained by [Tech for Good](https://techgood.co/). Licensed under
[Apache-2.0](LICENSE).

> [!IMPORTANT]
> **GoodVMS is free.** Any organisation can download it and host it on
> its own server, with no licence fee, subscription or sign-up: the only
> cost is the server. [Installing](#installing) shows how. An
> organisation without technical staff can engage a vendor of its choice
> to set it up and host it on its behalf.

![The public portal's home page, with a photo, a welcome and what's coming up](docs/guide/screenshots/volunteers/01-portal-home.desktop.png)

## What it does

- **For volunteers:** a public portal with events and programmes; signing
  up with no password, by emailed links; reminders; QR check-in at the
  venue; hours, thank-yous and certificates; their own data to download
  or erase.
- **For staff:** events with roles and places, programmes with recurring
  sessions, rosters and attendance, messages and announcements,
  volunteers' records, reports, and a list of regulars to follow up.
- **For admins:** branding, profile fields, the privacy notice,
  certificates, the team and its roles, exports, and an audit log in
  plain words, with alerts.
- **Security and privacy:** personal data encrypted with a key per
  person, permissions checked at every route and again by the data
  layer, no outside requests or tracking, and encrypted nightly backups.

The [changelog](CHANGELOG.md) has the full list.

## Try the demo

On a machine with Docker:

```sh
git clone https://github.com/tech-good/goodvms.git
cd goodvms/deploy
./vms install --demo
```

It runs a separate, clearly labelled installation on
http://localhost:8095, filled with made-up volunteers, events,
programmes, attendance and certificates, with its email going to a test
inbox on http://localhost:8026. It prints a link for creating your own
admin account. `./vms demo reset` fills it again, and `./vms demo
remove` deletes it.

## Installing

On a Linux server with Docker:

```sh
git clone https://github.com/tech-good/goodvms.git
cd goodvms/deploy
./vms install
```

It asks for your address and your mail server, generates passwords and
keys, shows the keys once for you to save, starts everything on
`127.0.0.1:8080`, and prints a single-use link for creating the first
admin. Put your own proxy in front: see [docs/install.md](docs/install.md).
`./vms update`, `backup` and `restore` look after it from then on, and
`./vms set-domain` moves it to a new address.

## Documentation

- [User guide](docs/guide/README.md): every journey, with screenshots on
  a desktop and a phone, for [volunteers](docs/guide/volunteers.md),
  [the team](docs/guide/team.md) and [admins](docs/guide/admins.md).
- [Installing and running it](docs/install.md).

## Developing

Node.js 22.12 or later (the image uses 26), and Docker for the database
and test inbox.

```sh
npm ci
npm run db:test:up            # PostgreSQL 18 on 55432, Mailpit on 51025 / 58025
npm test                      # unit tests
npm run test:integration      # against the real database and inbox
npm run lint && npm run typecheck && npm run check:access
npm run build && npm run test:e2e -- --project=desktop --project=phone
# ^ set CHROME_PATH to use an installed Google Chrome, as CI does
```

CI tests in Google Chrome only. Before each release, run the core
journeys in Firefox and WebKit locally too (`QLT-2`). They need
Playwright's own builds of those browsers, at the version
`@playwright/test` expects, and their system libraries; Playwright's
image has both:
`docker run --rm --network host -v "$PWD:/work" -w /work mcr.microsoft.com/playwright:v1.65.1-noble npx playwright test --project=firefox --project=webkit --project=iphone`
(with the app built and `npm run db:test:up` running).
The load test is in `tests/perf/`.

On a machine without Playwright's own Chromium, point the end-to-end tests
at an installed one with `CHROME_PATH=/usr/bin/google-chrome`.

To run the app itself, against the test database and inbox:

```sh
cp .env.example .env
npm run cli -- keys generate --out ./keys.json
npm run cli -- migrate
npm run build && npm start    # http://localhost:8080
npm run worker                # in another terminal: sends email
npm run cli -- setup-link     # the link for creating the first admin
```

Email lands in the test inbox at http://127.0.0.1:58025.

Every test names the requirements it checks, such as
`test("ENC-2: a value moved to another row fails to decrypt", ...)`.

## Layout

```
app/            Next.js routes
proxy.ts        adds the Content Security Policy's nonce; never decides access
src/
  access/       roles, policies and the access wrappers
  crypto/       envelope encryption, blind index, key file
  data/         the data access layer: every read and write, each checking
                the caller's permission
  auth/         passwords, authenticator codes, recovery codes, rate limits
  actions/      server actions, each declared through an access wrapper
  email/        templates and the mail server connection
  domain/       pure rules: event times, readable URLs, summaries
  ui/           shared components
  server/       the front guard and security headers
  worker/       pg-boss jobs
  cli/          commands run inside the container
  entry/        process entry points for the image
  i18n/         next-intl set-up (English only in the MVP)
  log/          the redacting logger
messages/       interface text
drizzle/        SQL migrations
deploy/         compose.yaml, the vms command, the database's init script,
                example proxy configurations
tests/          unit/, integration/, e2e/, demo/, guide/ (its screenshots),
                and perf/ (the load test)
data/           the bundled list of breached passwords
docs/           the user guide and the installation notes
```

## Forking

Each organisation forks GoodVMS and manages its own fork. Before
changing yours, read [AGENTS.md](AGENTS.md): the working rules for
people and their coding assistants. Each organisation that runs GoodVMS
is responsible for its own installation's security.
