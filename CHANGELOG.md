# Changelog

Every release says plainly whether it fixes a security issue (`REL-3`).
Releases are tagged `v<version>`.

## 1.0.0 (2026-12-02)

The first public release of GoodVMS: open-source volunteer management
that each organisation runs on its own server.

### Security fixes

None. This is the first release.

### What's in it

- **Volunteers** sign up through the organisation's own portal, agreeing
  to its privacy notice, and sign in with single-use emailed links, with
  no password. They sign up for event roles and cancel before a cut-off,
  join programmes on the days that suit them, check in at the venue,
  see their hours and certificates, choose which emails they get,
  download all their data, and erase their account.
- **The public portal** shows the organisation's photos and welcome,
  what's coming up, events with a photo, roles and free places, and
  programmes with their next sessions; it filters by date and category,
  and is built for search engines and sharing.
- **Programmes** for regular volunteering: daily, weekly on chosen days
  or monthly, keeping local time across daylight saving; skip or change
  one session; members and the days they come; a sheet per session.
- **QR check-in:** a screen at the venue shows a code that changes every
  30 seconds; volunteers scan it, or type its short code, and are marked
  attended. Marking by hand works too, including everyone at once.
- **Thank-yous and follow-up:** a thank-you with the volunteer's hours
  after each event or session, a one-tap rating with an optional comment
  that staff see without names, and a list of regulars who have stopped
  coming, with a weekly digest.
- **Certificates** in one of three designs, with the organisation's logo
  and signatory, sent as PDFs, downloadable again, and optionally
  checkable online through their QR code.
- **The team:** admins, staff and viewers sign in with a password and an
  authenticator app, with recovery codes, step-up before sensitive
  actions and session limits. Staff run events and programmes, rosters,
  attendance and hours, messages and announcements, volunteers' records,
  reports and follow-up.
- **Admins** set the organisation's details, branding, profile fields,
  privacy notice, guardian-consent age (younger people are asked to
  contact the organisation, which arranges their volunteering offline),
  session and retention rules, and certificates; invite the team; export
  and erase volunteers' data; and read an audit log in plain words.
- **Security and privacy throughout:** every personal field encrypted
  with a key per person; permissions checked at every route and again
  in the data layer; parameterised queries only; an insert-only,
  hash-chained audit log, with alerts to admins; a strict Content
  Security Policy and no outside requests, fonts or tracking; non-root,
  read-only containers.
- **Running it:** `./vms install` on a server with Docker, then `update`,
  `backup`, `restore` and more; nightly backups encrypted with a key
  whose private half isn't on the server; example nginx and Caddy
  configurations.
- **A demo:** `./vms install --demo` runs a separate, clearly labelled
  installation filled with made-up data, to try every feature.
- **Documentation:** a user guide with screenshots for volunteers, the
  team and admins, and installation notes.

### Known limitations

English only so far; no passkeys, emailed codes or key rotation yet;
data downloads are JSON only.

Tested in Google Chrome on desktop and phone sizes, and in Firefox,
WebKit and on an iPhone size for the core journeys, with automated
accessibility checks (axe) on every page. Accessibility checks by people
(keyboard only, a screen reader, 200% zoom) weren't done for this
release.
