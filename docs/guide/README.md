# GoodVMS user guide

How people use GoodVMS, step by step, with screenshots on a desktop
and on a phone. The examples follow a fictional organisation, **The
Giving Charity**, through its first weeks.

| Guide | For | Covers |
|---|---|---|
| [Volunteers](volunteers.md) | Anyone who volunteers | Finding events, signing up, confirming, your profile and hours, cancelling, your data, emails, certificates, checking in, saying how it went |
| [Team members](team.md) | Staff and viewers | Signing in, creating events, rosters and attendance, QR check-in, thank-yous and ratings, follow-up, messages and announcements, reports, volunteers' records, certificates |
| [Admins](admins.md) | The organisation's admins | First-time set-up, settings and branding, the privacy notice, inviting the team, confirming sensitive actions, exports, the audit log, certificate settings |

Installing and running the server is in [install.md](../install.md).

## Who can do what

| | Volunteer | Viewer | Staff | Admin |
|---|:-:|:-:|:-:|:-:|
| Browse public events | ✓ | ✓ | ✓ | ✓ |
| Sign up for events, see own hours, download own data | ✓ | | | |
| See events, rosters (names only) and reports | | ✓ | ✓ | ✓ |
| Create and change events, take attendance, message volunteers | | | ✓ | ✓ |
| See and correct volunteers' records | | | ✓ | ✓ |
| Invite the team, change settings, export everyone, erase volunteers, read the audit log | | | | ✓ |

Volunteers sign in with a link sent by email and have no password. Team
members sign in with a password and a code from an authenticator app.

## About the screenshots

Every screenshot comes from a real run of GoodVMS with sample data, at
1280 pixels wide on a desktop and on a phone. Authenticator keys, QR codes
and recovery codes are masked. Long phone pages are cut short.

To retake them after changing a screen:

```sh
npm run db:test:up
npm run build
npm run guide:screenshots   # writes docs/guide/screenshots/
```

The script is `tests/guide/screenshots.spec.ts`. If a step's wording in
these guides changes, update the guide too.
