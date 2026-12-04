# Skolar ERP on one server (Docker)

The whole platform, its data included, in one folder owned by the `skolar`
user, run by that user's own rootless Docker. Nothing in it runs as root on
the host, and it shares nothing with other apps on the machine except nginx.

```
/home/skolar/skolar-erp/
├── compose.yaml        what runs (copied from app/deploy/compose.yaml)
├── .env                settings and secrets, mode 600 (template: app/deploy/env.example)
├── erp                 the helper: ./erp up, ./erp logs, ./erp backup, ...
├── README.md           this file
├── app/                the code (a git archive of the repository)
└── data/
    ├── postgres/       the database
    ├── redis/          sessions, rate limits
    ├── mosquitto/      the event bus queue
    ├── uploads/        files people upload
    └── backups/        nightly database dumps and uploads, kept 14 days
```

## What runs

| Service | What | Reachable from |
|---|---|---|
| `website` | Sign-in and every portal (`/app`, `/staff`, `/student`, `/parent`, `/super-admin`) | `127.0.0.1:3100`, via nginx |
| `school-site` | Renders school websites for the principal portal's website editor | the website only |
| `backend` | Every API service in one process | the website only |
| `migrate` | Database migrations, before each backend start | none (exits) |
| `consumer` | Analytics: keeps student profiles up to date | none |
| `postgres`, `redis`, `mqtt` | Database, cache, event bus | the stack only |

Addresses: each school at `<slug>.skolarbot.com`, the console at
`superadmin.skolarbot.com` (docs/school-subdomains.md). This server is the ERP
only. A school's address opens its sign-in and portals, and any other path
there opens the sign-in. The console's address sends anything that is not the
console to skolarbot.com. The marketing site (skolarbot.com, www) runs
elsewhere, and its code, part of the same Next.js app, is never served from
here. nginx on the host (`app/deploy/nginx/skolar-erp.conf`) takes these
addresses from Cloudflare only and proxies them to the website.

## Security

- **Isolation.** Rootless Docker as `skolar`: a container that broke out would
  be the unprivileged `skolar` user, not root. Containers run as non-root users
  with every Linux capability dropped and `no-new-privileges`; the backend's
  filesystem is read-only. CPU, memory and process limits keep the stack from
  starving other apps on the server.
- **Network.** Only the website is published, on `127.0.0.1`. The database,
  Redis and MQTT have no published ports. nginx answers only Cloudflare's
  addresses (444 for anyone else) and passes on the visitor's real address.
- **Database.** The app connects as `skolar_app`, which row-level security holds
  to one school at a time. The owner's password is given only to migrations and
  operator commands, never to the processes that serve requests.
- **Sign-in.** Each school's sessions work only on its own address. The super
  admin signs in only at `superadmin.`, with a password and a code from an
  authenticator app; no session is issued without the code. Wrong passwords and
  wrong codes are rate-limited per address and per account.
- **Secrets.** Every password and key in `.env` is random (`openssl rand -hex 32`).
  `.env` and the backups are readable by `skolar` only.

## Everyday commands

Sign in to the server, then `sudo -iu skolar` and `cd ~/skolar-erp`.

| | |
|---|---|
| `./erp ps` | what is running, and its health |
| `./erp logs -f backend` | follow one service's log |
| `./erp restart website` | restart one service |
| `./erp backup` | database + uploads now (a cron job runs it nightly) |
| `./erp superadmin` | create the platform admin from `.env`, if missing |
| `./erp reset-2fa <email>` | lost phone: clear the authenticator, sign the account out |
| `./erp set-password <email>` | new password for an account, sign it out |
| `./erp psql` | a database shell |
| `./erp dc <args>` | any `docker compose` command on this stack |

## Updating the code

From a checkout of the repository:

```sh
git -c core.autocrlf=false archive --format=tar.gz -o skolar-erp.tgz HEAD
scp skolar-erp.tgz <server>:/tmp/ && ssh <server> 'sudo -u skolar -H /home/skolar/skolar-erp/erp update /tmp/skolar-erp.tgz'
```

`core.autocrlf=false`: on Windows a checkout has CRLF line endings, and the
shell scripts in here do not run with them; the archive then takes the files
as the repository holds them (LF).

`update` backs up first, keeps the previous code as `app.prev`, rebuilds and
restarts; migrations run on the way up. `./erp rollback` goes back to
`app.prev` (the database is not rolled back: restore a dump for that).

### Automatic deploys (GitHub Actions)

A push to main that passes CI runs `ssh skolar@<server> deploy <commit>` with
GitHub's deploy key, whose `authorized_keys` entry forces `ci-receive`. The
server does not take code from GitHub Actions. On a private repository on the
Free plan, the key's secrets are readable by every branch's workflow. So
`ci-receive` fetches main itself into `src.git` with a read-only key of its own,
refuses a commit that is not on main, and deploys main's newest commit.

One-time setup, as `skolar`:

```sh
ssh-keygen -t ed25519 -N '' -C 'skolar-erp server (read-only)' -f ~/.ssh/github_erp_ro
cat >> ~/.ssh/config <<'CFG'
Host github-erp
  HostName github.com
  User git
  IdentityFile ~/.ssh/github_erp_ro
  IdentitiesOnly yes
CFG
# github.com's host keys, from GitHub's own API over https:
curl -fsS https://api.github.com/meta | python3 -c \
  'import json,sys; [print("github.com", k) for k in json.load(sys.stdin)["ssh_keys"]]' >> ~/.ssh/known_hosts
git clone --bare --single-branch --branch main github-erp:<owner>/<repo>.git ~/skolar-erp/src.git
```

Add `~/.ssh/github_erp_ro.pub` to the repository as a deploy key **without**
write access (`gh repo deploy-key add <file> --title …`, no `--allow-write`).

## Test data in a school

`scripts/seed` fills one school with made-up data in every module: classes,
about a thousand students and their families, staff, timetable, and two years
of attendance, exams, fees, payroll, transport, library, notices and more. To
fill a school made in the super admin console (here Demo School), with its own
principal left as they are:

```sh
./erp backup
grep -q '^SEED_LOGIN_PASSWORD=' .env || echo "SEED_LOGIN_PASSWORD=<12+ characters>" >> .env
export SEED_LOGIN_PASSWORD="$(sed -n 's/^SEED_LOGIN_PASSWORD=//p' .env)"
./erp dc run --rm --no-deps -v "$PWD/app/scripts:/app/scripts:ro" \
  -e SEED_SCHOOL_SLUG=demoschool -e "SEED_SCHOOL_NAME=Demo School" \
  -e SEED_PRINCIPAL_EMAIL=<principal's login> -e SEED_PRINCIPAL_NAME=<their name> \
  -e SEED_LOGIN_PASSWORD -e PYTHON=python -e PYTHONDONTWRITEBYTECODE=1 \
  --entrypoint bash tool -c 'DATABASE_URL="$OWNER_DATABASE_URL" exec bash /app/scripts/seed/seed_all.sh'
```

It is safe to run again (it updates what it made). It also makes test logins
(`teacher@`, `parent@` and `student@demo.skolarbot.com`, two named teachers),
all with `SEED_LOGIN_PASSWORD`. The made-up e-mail addresses are on domains
that take no mail (`example.com`, `greenvalley.edu`). To take the data out
again, restore the backup made before it.

## Restoring a backup

```sh
./erp down
./erp dc up -d postgres
./erp dc exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists'   < data/backups/db-<time>.dump
tar -C data -xzf data/backups/uploads-<time>.tar.gz
./erp up
```

## Not in this stack

- Skolar AI apps (AI Lab, the AI teacher and tutor, Kids): separate projects.
- The LMS content bank (its own database): its routes answer 503 until set up.
- Off-site backups: the dumps stay on this server. Copy `data/backups` off it.
