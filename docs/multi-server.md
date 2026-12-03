# Running schools on several servers

One **central** server runs the website, the super admin console and the control
plane (`backend/control-plane`). Schools live on **school servers** ("cells"): a
shared server holds several schools, a dedicated one holds one. The central server
is itself the first school server, `primary`, so a single-server deployment is
simply a central server with no other servers yet.

```
             skolarbot.com  (website + sign-in)      admin.skolarbot.com (super admin)
                        \                               /
                         \        central server       /
                          [ website | super-admin | backend + control-plane ]
                           |  login routing   |  AI gateway (holds provider keys)
            ---------------+------------------+----------------
            |                                  |
   school server "primary"             school server "s2"  (own DB, own portals)
   (the central server itself)         student.s2… staff.s2… app.s2… parent.s2…
```

- **Sign-in**: the website asks the control plane which server holds the email
  (or school code), checks the password on that server, and opens that server's
  portal. The session is the school server's own.
- **AI**: school servers hold no provider key. Their AI calls go to the central
  gateway, which applies the school's plan and allowances, picks the model, and
  records tokens per school and per person (Super Admin → AI Usage).
- **Subscriptions**: plans and each school's term live centrally (Super Admin →
  Subscriptions) and are pushed to the school's server, which enforces them.
- Only the sign-in step goes through the central server. After that, a person's
  browser talks to their school's server directly.

## The central server (today's server)

In the backend `.env`:

```
CELL_SECRET=<long random string>     # registers this server as "primary"
CP_SECRET_KEY=<long random string>   # encrypts keys saved from the console
CENTRAL_URL=https://admin.skolarbot.com
PORTAL_DOMAIN=skolarbot.com
OPENAI_API_KEY=...                   # or set keys in Super Admin → AI Models & Keys
INTERNAL_SERVICE_TOKEN=...           # also give the website process this value
```

With `CELL_SECRET` set, this server's own AI calls go through its gateway too, so
the usage dashboard covers every school. Then, in the console: **Servers** (the
primary appears), **Subscriptions → Sync from servers**, and **AI Models & Keys**
(enter prices so costs show).

## Adding a school server

1. Install the ERP on the new VM as usual (own Postgres, run the migrations).
2. Super Admin → **Servers → Add server**: its backend address as the central
   server reaches it, and its portal domain (e.g. `s2.skolarbot.com`, giving
   `student.`, `staff.`, `parent.`, `app.` under it). Press **Test** beside the
   address: it must find a running Skolar ERP backend there before **Add server**
   is allowed. Copy the `.env` block it shows — the key is shown once.
3. On the new VM, add that block to the backend `.env` and restart. It contains
   `CP_ENABLED=false` (no control plane there) and points its AI at the gateway.
4. Point the new portal domain's DNS at the VM.
5. **Check** the server, then **Sync schools**. Add schools to it from
   Schools → Add School → Server.

A server can be set to **draining** (no new schools) or **disabled** (left out of
sign-in routing, and its AI is refused). Disabling asks first and says how many
schools, students and staff it cuts off; the primary server can't be disabled.
**Edit** changes a server's name, kind, region, portal domain or address; a changed
address must pass **Test**, which also checks that the server there holds this
server's key. The primary's address comes from `SELF_API_URL` in its own `.env`.
**New key** issues a replacement key; the server needs it in its `.env`.

## Moving a school to its own server

Restore that school's data onto the new server's database (same school id), then
**Sync schools** on the new server: the directory moves the school to it. Remove
it from the old server afterwards.
