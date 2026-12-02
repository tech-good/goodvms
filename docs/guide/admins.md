# Admins

Rosa set up The Giving Charity's GoodVMS. This guide follows her from the
first link to the audit log. Admins can also do everything in the
[team members' guide](team.md).

[Back to the guide](README.md) · Installing the server is in
[install.md](../install.md).

## First-time set-up

### 1. Creating the first admin

There are no default accounts. `./vms install` prints a single-use link,
valid for 24 hours, that creates the first admin. (`./vms setup-link`
makes a new one while there is no admin.) Rosa gives her name, email
and a password: at least 8 characters, and not one of the passwords
known from breaches.

<p>
  <img src="screenshots/admins/01-create-first-admin.desktop.png" alt="Create the first admin account: name, email and password" width="640">
  <img src="screenshots/admins/01-create-first-admin.mobile.png" alt="The same page on a phone" width="200">
</p>

### 2. The authenticator app

Every team sign-in needs a code from an authenticator app. Rosa scans the
QR code, or types the key, into an app such as Google Authenticator,
Microsoft Authenticator, 2FAS or Aegis, then enters the code it shows.
(Masked in these screenshots.)

<p>
  <img src="screenshots/admins/02-authenticator.desktop.png" alt="Set up your authenticator app: a QR code, a key, and a code field; the QR code and key are masked" width="640">
  <img src="screenshots/admins/02-authenticator.mobile.png" alt="The same page on a phone" width="200">
</p>

### 3. Recovery codes

Ten recovery codes follow, shown once. Each signs in once if the phone is
lost. Rosa keeps them in the charity's password manager. (Masked here.)

<p>
  <img src="screenshots/admins/03-recovery-codes.desktop.png" alt="Save your recovery codes: ten codes, masked" width="640">
  <img src="screenshots/admins/03-recovery-codes.mobile.png" alt="The same page on a phone" width="200">
</p>

### 4. The overview

The team overview lists the first steps: publish a privacy notice,
choose the profile fields, make the portal your own, invite the team and
create an event. Each is ticked off once it's done, and the list goes
when all five are. Until a privacy notice is published, volunteers can't
sign up. Below them, **Coming up** lists the next events and programme
sessions, with places taken, each linking to its roster; staff and
viewers see it too.

<p>
  <img src="screenshots/admins/04-team-overview.desktop.png" alt="Team overview: five first steps, none done yet, an empty Coming up, no one to follow up, and the backup status" width="640">
  <img src="screenshots/admins/04-team-overview.mobile.png" alt="The overview on a phone" width="200">
</p>

## Settings

### 5. The organisation and its rules

**Settings** holds the organisation's name and time zone, the portal's
text for search engines, the guardian-consent age, which profile fields
to collect (each off, optional or required), the skills volunteers can
pick from, the cancellation cut-off, reminder timing, how long to keep
data, and team session limits. Every date and time on screen follows
the time zone set here. Saving settings needs a fresh code, and every
admin is emailed when security or privacy settings change.

<p>
  <img src="screenshots/admins/05-settings.desktop.png" alt="Settings: organisation, portal, privacy, profile fields, sign-ups, keeping data and team sessions" width="640">
  <img src="screenshots/admins/05-settings.mobile.png" alt="Settings on a phone" width="200">
</p>

### 6. Branding

The welcome text, footer contact details, accent colour, maps, website
and social pages, and logo. Text is plain: no HTML. A colour too light to
read is refused. Each event's and programme's place links to the map
service chosen here (OpenStreetMap, Google Maps or Apple Maps). Links to
the charity's website and social pages appear in every page's footer;
they must start with `https://`. The logo is a PNG, JPEG or WebP image up
to 1 MB; SVG isn't accepted, as it can carry scripts. The site's icon, in
browser tabs and on phones' home screens, is made from it.

<p>
  <img src="screenshots/admins/06-branding.desktop.png" alt="Branding: welcome text, footer, accent colour, the current logo, and Upload logo" width="640">
  <img src="screenshots/admins/06-branding.mobile.png" alt="Branding on a phone" width="200">
</p>

Below it are the home page's three photos, which play as a slideshow
behind the welcome text. They start as public-domain photos of
volunteering. To use your own, choose a PNG, JPEG or WebP image up to
8 MB, describe it for people who can't see it, and select **Replace
photo**. Wide photos, at least 1920 pixels across, look best. Each upload
is saved again as a new image, which drops its metadata, such as where a
phone took it. **Restore the default photo** puts the original back.

<p>
  <img src="screenshots/admins/06-home-photos.desktop.png" alt="Home page photos: the three photos, each with a file to upload, its description and Replace photo" width="640">
  <img src="screenshots/admins/06-home-photos.mobile.png" alt="Home page photos on a phone" width="200">
</p>

### 7. The privacy notice

Rosa writes what the charity keeps, why, who sees it, how long, and how
to get a copy or ask for deletion, then publishes it as version 1. Sign-up
opens. Publishing a new version asks every volunteer to read and agree
to it at their next visit.

<p>
  <img src="screenshots/admins/07-privacy-notice.desktop.png" alt="Privacy notice: version 1 is published" width="640">
  <img src="screenshots/admins/07-privacy-notice.mobile.png" alt="The privacy notice on a phone" width="200">
</p>

## Inviting the team

### 8. Team members

**Team members** lists the team, with roles and when they were last active.
Admins invite people as **Admin**, **Staff** or **Viewer**, change roles,
and suspend members, which signs them out at once. There must always be
at least one admin. **Sign out everyone** ends every other session if an
account may have been misused.

<p>
  <img src="screenshots/admins/08-members.desktop.png" alt="Team members: Rosa and the invited Kofi, the invitation form and Sign out everyone" width="640">
  <img src="screenshots/admins/08-members.mobile.png" alt="Members on a phone" width="200">
</p>

### 9. The invitation email

Kofi gets a link, valid for 72 hours.

<p>
  <img src="screenshots/admins/09-invitation-email.desktop.png" alt="The invitation email" width="640">
  <img src="screenshots/admins/09-invitation-email.mobile.png" alt="The same email on a phone" width="200">
</p>

### 10. Joining

Kofi sets a password, then an authenticator app and recovery codes, as
Rosa did. Every admin is emailed when he joins.

<p>
  <img src="screenshots/admins/10-accept-invitation.desktop.png" alt="Join the team: invited as staff; set your password" width="640">
  <img src="screenshots/admins/10-accept-invitation.mobile.png" alt="The same page on a phone" width="200">
</p>

## Privacy and security

### 11. Confirming it's you

Sensitive actions ask for a fresh code if the last one was more than 15
minutes ago: inviting people, changing roles, settings, exporting
volunteers' data, and erasing volunteers.

<p>
  <img src="screenshots/admins/11-confirm-its-you.desktop.png" alt="Confirm it's you: a code from the authenticator app" width="640">
  <img src="screenshots/admins/11-confirm-its-you.mobile.png" alt="The same page on a phone" width="200">
</p>

### 12. Exporting everyone

On **Volunteers**, admins can export every volunteer's personal data as
JSON. Every admin is emailed when it happens. Keep the file safe and
delete it afterwards.

<p>
  <img src="screenshots/admins/12-export.desktop.png" alt="Export all volunteers: Ready, with Download the export" width="440">
  <img src="screenshots/admins/12-export.mobile.png" alt="The export on a phone" width="200">
</p>

### 13. The audit log

**Audit log** answers "what could this account reach?" and "who touched
this record?". Filter by an account's email, a record, and dates; each
name links to that account's history, and each record to its own. Here,
everything Kofi did. Entries can't be changed or deleted by the app, and
a nightly check reports if anyone alters them in the database.

<p>
  <img src="screenshots/admins/13-audit-log.desktop.png" alt="The audit log filtered to Kofi's account" width="640">
  <img src="screenshots/admins/13-audit-log.mobile.png" alt="The audit log on a phone" width="200">
</p>

Admins are also emailed, within a minute, about bulk exports, security
or privacy settings changes, five failed sign-ins in 15 minutes on a
team account, an account reading more than 200 volunteer records in an
hour, a failed backup, or a broken audit chain.

### 14. Your account

Every team member can change their password, replace their authenticator
app, make new recovery codes, and sign out on every other device. Each
change is emailed to them and to the admins.

<p>
  <img src="screenshots/admins/14-account.desktop.png" alt="Your account: password, authenticator app, recovery codes and sessions" width="640">
  <img src="screenshots/admins/14-account.mobile.png" alt="Your account on a phone" width="200">
</p>

### 15. Backups

The overview shows when the last backup was made, and warns if one
failed. The server makes one every night; restoring is done on the
server (see [install.md](../install.md#restoring)).

<p>
  <img src="screenshots/admins/15-overview-after.desktop.png" alt="The overview with the backup status" width="640">
  <img src="screenshots/admins/15-overview-after.mobile.png" alt="The overview on a phone" width="200">
</p>

## Certificates

### 16. Certificate settings

Under **Settings**, **Certificates** sets how every certificate looks:
one of three designs (Classic, Modern or Minimal), each in the
organisation's accent colour and with its logo from Branding, and the
signatory's name, title and, optionally, a signature image. Each design
has a preview with sample text.

The **verification page** is off at first. When it's on, each certificate
carries a QR code and a link to a page showing the volunteer's name, the
event or programme, the dates and the hours; a revoked certificate shows
as not valid. Admins can also download all of an event's certificates in
one PDF, which counts as a bulk export: it needs a fresh code, is logged,
and every admin is told.

<p>
  <img src="screenshots/admins/16-certificates.desktop.png" alt="Certificate settings: the Classic design with previews, Rosa Mendes as signatory, the verification page on, and a signature on file" width="640">
  <img src="screenshots/admins/16-certificates.mobile.png" alt="Certificate settings on a phone" width="200">
</p>
