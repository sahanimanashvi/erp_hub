# Every school at its own address

With this switched on, each school signs in at its own address and its portals
run there:

| Address | What it is |
|---|---|
| `green-valley.skolarbot.com/login` | Green Valley's sign-in page (its name on it) |
| `green-valley.skolarbot.com/app`, `/staff`, `/student`, `/parent` | Green Valley's portals |
| `green-valley.skolarbot.com/` and any other path | Green Valley's public website (school-site) |
| `admin.skolarbot.com` | The super admin console and its sign-in, nothing else |
| `skolarbot.com` | The platform's site. Its `/login` checks the password, then sends the person to their school's address (asking which school if they belong to several), and has a "school code" box |

The address label is the school's slug, which already decides its public
website's address. Reserved names (`www`, `app`, `admin`, ...; see
`libs/py-common/skolar_common/reserved.py`) can never be a school's.

## What it guarantees

A session made on a school's address is **tied to that school**. The tokens carry
two claims: `bnd` (the school's id) and `site` (its address label).

- **Signing in** on a school's address works only for someone who belongs to that
  school. Anyone else is told "This account is not part of Green Valley". Platform
  administrators are refused on school addresses and on the platform's own address.
  The administrators' address takes platform administrators only.
- **A token refresh** keeps the tie. A tied session is refused on any other school's
  address and on the administrators' address.
- **The school switch** (`/api/tenancy/context/switch`) opens only the tied school,
  even for a person who belongs to several. "Log in as" passes the tie on to the
  session it opens.
- **`/api/tenancy/memberships/me`** lists only the tied school.
- **Every API call** made through a school's address must carry that school's
  session, and every call made through the administrators' address must carry an
  administrator's session. Anything else gets `401 wrong_site`, and the portal
  signs in again (middleware `site_guard` in `backend/server.py`).
- Cookies have no `Domain`, so a browser keeps each address's cookies to that
  address.

The backend reads the address from `X-Forwarded-Host`, which the website's
proxy sets to the browser's Host (overwriting any value the browser sent). Calls
that do not come through a school's or the administrators' address are not
restricted. That includes the Android app on `app.skolarbot.com/api`, server-to-server
calls and the API called directly, and it keeps the apps and scripts working. Keep
the backend's own port closed to the internet, as it is now, so that every browser
reaches it through the website.

The credentials email for a new school login links to the school's own sign-in
page. The super admin's "school created" panel shows that address too.

## Switching it on

Everything is off unless both of these are set:

| Where | Setting |
|---|---|
| Backend (`backend/.env`) | `SCHOOL_SUBDOMAINS=1`, plus `PORTAL_DOMAIN=skolarbot.com` (already set) |
| Website build and run (the shell that runs `deploy.sh` and pm2) | `SCHOOL_SUBDOMAINS=1`. `ecosystem.dev.config.js` turns it into `NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1`, and it needs `SINGLE_ORIGIN` (the default). Rebuild the website after changing it. |

### DNS and certificate

- A wildcard DNS record `*.skolarbot.com` pointing at the server (A/AAAA or a
  proxied Cloudflare record), alongside `skolarbot.com`.
- A wildcard certificate for `*.skolarbot.com` and `skolarbot.com`. Let's Encrypt
  issues wildcards only through the DNS challenge, for example certbot with the
  Cloudflare DNS plugin.

### nginx

The website (port 3000) is now the single entry point for every address:

- `skolarbot.com`, `admin.skolarbot.com` and `*.skolarbot.com` all go to
  `127.0.0.1:3000`. Pass the original Host (`proxy_set_header Host $host;`) and
  `X-Forwarded-Proto`.
- The wildcard no longer goes straight to school-site (3006). The website serves
  the sign-in page and the portals on a school's address and forwards every other
  path to school-site. School-site now reads the school from `X-Forwarded-Host`
  when the website reaches it on a loopback address. It can then listen on
  127.0.0.1 only.
- The existing exact-match hosts (`app.`, `student.`, `staff.`, `parent.`) can stay
  as they are. They still redirect to the platform's paths.

A school's public-website page with the same path as a portal (`/login`, `/app`,
`/staff`, `/student`, `/parent`) is hidden by the portal. Choose other page
addresses for those.

## Trying it locally

`scripts/local.sh web` builds the website with `NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1`,
`NEXT_PUBLIC_PORTAL_DOMAIN=localhost:3000`, `NEXT_PUBLIC_ADMIN_SUBDOMAIN=superadmin`
and `SCHOOL_SITE_PROXY=off`, where `off` means no school-site runs and a school's
`/` opens its sign-in page. The `backend/.env` that `scripts/local.sh setup` writes
has `SCHOOL_SUBDOMAINS=1`. Browsers send every `*.localhost` name to this machine,
with no DNS or hosts file:

- `http://<slug>.localhost:3000/login`: a school's sign-in page
- `http://superadmin.localhost:3000/login`: the super admin's sign-in

The platform's own address (`http://localhost:3000`) has no sign-in here: the
platform's marketing site is a separate repository.

## Not covered yet

- Schools on another server (the control plane's multi-server setup) keep that
  server's own portal addresses. Giving them school addresses needs the same
  DNS, nginx and settings on that server, under its own domain.
- 2FA and an IP allowlist for the administrators' address.
- Custom domains for schools (`erp.dpsschool.in`).
