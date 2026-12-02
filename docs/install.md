# Installing GoodVMS

## What you need

- A Linux server with at least 2 vCPU and 4 GB of memory, and Docker
  with Compose v2.
- An address for the site, such as `volunteer.example.org`, pointing at
  the server. A subdomain of your organisation's own domain lets your
  main website stay as it is. Write it in lowercase; you can change it
  later (see [Changing the address](#changing-the-address)).
- Something in front of the app that serves HTTPS. That is your choice:
  nginx, Caddy, a cloud load balancer, or another hosting mechanism.
- An encrypted disk. Your host's disk or volume encryption protects a
  stolen disk; GoodVMS encrypts personal data on top of that.

## Install

```sh
git clone https://github.com/tech-good/goodvms.git   # or your fork
cd goodvms/deploy              # the directory with compose.yaml and vms
./vms install
```

`vms install`:

1. checks Docker;
2. asks for the site's address, and your mail server's details;
3. writes `deploy/.env` (readable only by you) with new database
   passwords;
4. builds the image from your fork's code;
5. generates the key file and the backup key, and **shows them once**;
6. creates the database, applies migrations, and starts the app and the
   worker;
7. prints a link for creating the first admin account.

The app then listens on `127.0.0.1:8080` only. Nothing is reachable from
outside until you put a proxy in front.

## Email

GoodVMS emails sign-in links, invitations and security notices, so it
needs a mail server: your organisation's own, or a sending service such
as your email provider's SMTP relay. `vms install` asks for:

- the host and port, usually 587;
- the encryption: `starttls` (usually port 587) or `tls` (usually 465).
  Unencrypted connections aren't allowed;
- a user name and password, if the server needs them;
- the address email comes from, such as `volunteer@your-domain`.

They're kept in `deploy/.env` as `SMTP_HOST`, `SMTP_PORT`, `SMTP_TLS`,
`SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM`. Change them there, then
run `./vms start`. Until they're set, email waits in the outbox and is
sent once they are.

To reach inboxes rather than spam folders, set up SPF, DKIM and DMARC for
the sending domain, as your mail provider describes.

## The first admin

There are no default accounts. `vms install` prints a link that creates
the first admin. It works once, for 24 hours, and only while there is no
admin. For a new one:

```sh
./vms setup-link
```

The first admin sets a password and an authenticator app, and saves
their recovery codes (step by step, with screenshots, in the
[admins' guide](guide/admins.md)). They then publish a privacy notice, which opens
volunteer sign-up, and invite the rest of the team from the Members page.

## Save the keys

`vms install` shows two things once, and waits until you type `saved`:

- **the key file,** which holds the keys that encrypt every volunteer's
  personal data;
- **the backup key's private half** (`AGE-SECRET-KEY-1...`), which is
  the only way to restore a backup. Only the public half stays on the
  server, so someone who steals the server can't read its backups.

- **Store a copy somewhere safe and separate from your backups,** such as
  your organisation's password manager.
- **Without the keys, the data can never be read again,** by anyone,
  including Tech for Good.
- **Never put the keys in the repository.** Forks are public.
- On the server, the key file lives in the `keys` Docker volume,
  readable only by the app's user. It is never in the image or the
  database.

## Put a proxy in front (HRD-7)

Whatever you put in front of the app must provide:

- **TLS,** with certificates renewed automatically;
- **HTTPS only:** plain HTTP redirects to HTTPS;
- **the client's address and the protocol,** in `X-Forwarded-For` and
  `X-Forwarded-Proto`, replacing whatever the client sent;
- **request size limits,** 5 MB is enough;
- **no direct access** to the app's port from outside the server.

Print a starting configuration with your address filled in:

```sh
./vms proxy-example nginx     # or: ./vms proxy-example caddy
```

The app checks these itself too (HRD-3): it redirects plain HTTP to your
address, refuses other plain-HTTP requests, sends HSTS, and trusts
forwarded headers only from the addresses in `TRUSTED_PROXIES` in
`deploy/.env`. A proxy on the same server reaches the app through
`172.30.80.1`, which is trusted by default. If your proxy is elsewhere,
add its address, and publish the app's port only to that network.

Then check from the server:

```sh
./vms check
```

## Changing the address

The address people use is set when you install, and every link GoodVMS
makes follows it: sign-in links in emails, check-in QR codes, the
certificate check page, share previews and the sitemap. To move to
another address, for example from a temporary one to your own domain:

```sh
./vms set-domain volunteer.example.org
```

It accepts a host name or a pasted address such as
`https://Volunteer.Example.org/`, keeps it in lowercase, sets
`APP_ORIGIN` in `deploy/.env`, ends local testing mode if the
installation was set up with `--local-testing`, and restarts the app
and the worker. Then:

1. point the new address's DNS at the server;
2. give your proxy the new address (`./vms proxy-example` prints a
   configuration with it), and run `./vms check`;
3. if email should come from the new domain too, change `MAIL_FROM` in
   `deploy/.env`, set the domain up with your mail provider (SPF, DKIM
   and DMARC), and run `./vms start`.

Links already emailed and QR codes on certificates already issued keep
the old address. If you can, keep the old address and have it redirect
to the new one.

## Backups

The worker makes an encrypted backup of the whole database every night
at 02:17 server time, and keeps the newest 14 on the server. Admins see
when the last one was made on the Team overview, and every admin is
emailed if one fails.

```sh
./vms backup        # one now, copied to deploy/backups/
./vms backups       # the backups kept on the server
```

A backup on the same server as the database protects against mistakes,
not against losing the server. **Keep copies somewhere else,** ideally
offline or on write-once storage, so ransomware or an intruder can't
delete them too:

- copy `deploy/backups/` off the server regularly, for example with a
  scheduled `rsync` to another machine, or to object storage with
  object lock (write-once) turned on;
- keep the backup key's private half, and the key file, apart from the
  backups: a backup stored with its keys protects nothing.

Backups are age-encrypted files, so the standard `age` tool can also
decrypt one: `age -d -i key.txt goodvms-....dump.age > vms.dump`.

## Restoring

```sh
./vms restore deploy/backups/goodvms-20261031-021700.dump.age --identity key.txt
```

`key.txt` holds the backup key's private half. Delete it again once
you're done. The restore goes into a fresh database first, and replaces
the live one only if all of it restores, so a failed restore, or the
wrong key, changes nothing. Each restore is recorded and shown to
admins.

### Onto a new server

1. Install as usual with `./vms install`, and ignore the new keys it
   shows.
2. Put the old key file back: `./vms keys import keys.json`. Without it,
   the restored data can't be decrypted.
3. Restore: `./vms restore <backup> --identity key.txt`.

## Updating

Pull your fork's changes, then:

```sh
./vms update
```

It backs up first, rebuilds the image from your copy's code, applies
migrations (which only move forward), and restarts. If something is
wrong afterwards, restore the backup it made.

Installations made before backups existed have no backup key yet. Add
one with `./vms keys add-backup-key`, and save the private half it
shows.

## Day to day

```sh
./vms status        # what's running
./vms setup-link    # a new link for the first admin, while there is none
./vms logs app      # follow the app's logs
./vms stop
./vms start
```

Key rotation arrives in a later release.

## Trying the demo

A demo shows GoodVMS with made-up data: a charity with 40 volunteers,
past and coming events, a weekly programme, attendance, certificates,
ratings and names to follow up. It's a separate installation, with its
own database, keys and ports, so it can run beside a real one, and
everything in it is labelled as a demo (`DEMO-1` to `DEMO-6`).

```sh
./vms install --demo     # build, fill with made-up data, start; prints the first-run link
```

- Open http://localhost:8095. Use the printed link to create an admin
  with your own authenticator app: the demo seeds staff and volunteers,
  but no admin.
- Every email goes to the demo's test inbox, http://127.0.0.1:8026, and
  nowhere else. Sign in as a volunteer with any of their addresses, such
  as `amina.yusuf@volunteers.test`; the link arrives there.
- `--domain demo.example.org` puts it behind your proxy instead, still
  sending email only to the test inbox.

```sh
./vms demo reset         # empty it and fill it again; prints a new first-run link
./vms demo update        # rebuild from this copy's code, keeping its data
./vms demo stop          # and start, status, logs, setup-link
./vms demo remove        # delete it and all its data
```

A real installation refuses to start on a demo's database (`DEMO-5`).

## If you fork

- Turn on GitHub's **secret scanning** and **push protection** for your
  fork (REL-5): Settings, then Code security.
- Customise through settings, not by editing core files, so upstream
  security releases merge cleanly.
- Keep `deploy/.env` and the keys out of the repository. The
  `.gitignore` already excludes them.
