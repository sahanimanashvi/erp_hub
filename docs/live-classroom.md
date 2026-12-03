# The live classroom

Online classes run on each school server's own **LiveKit** media server: video,
audio, screen share, the live teaching board, chat, raise hand, attendance and
recording. The class and their parents are told in the app, by push and on
**WhatsApp** when a class is scheduled, moved or cancelled, 15 minutes before it
starts, and when it goes live.

Until `LIVEKIT_*` is set, Online Class works as before (Zoom or a pasted link).

## What each person can do

| | Teacher | Principal / office | Student | Parent |
|---|---|---|---|---|
| Start / end the class | yes | yes | | |
| Camera, microphone | yes | yes | yes (teacher can lock) | no |
| Share screen | yes | yes | | |
| Draw on the board | yes | yes | when given the pen | |
| Chat | yes | yes | yes | read only |
| Raise hand | | | yes | |
| Mute / remove someone, lock mics, record | yes | yes | | |

The role is decided by the server and sealed into the person's LiveKit token;
the media server enforces it.

## One school server

1. **LiveKit and the recorder** (Linux, Docker):

   ```
   cd infra/livekit
   cp livekit.yaml.example livekit.yaml    # key, secret
   cp egress.yaml.example egress.yaml      # same key and secret
   docker compose -f docker-compose.yml up -d
   ```

2. **Firewall**: open `7881/tcp` and `50000-60000/udp`. Signalling (`7880`)
   goes through nginx.

3. **nginx**: a site `live.<domain>` proxying to `127.0.0.1:7880`, with
   websockets (`proxy_http_version 1.1`, `Upgrade`/`Connection` headers,
   `proxy_read_timeout 3600s`). The browser connects to `wss://live.<domain>`.

4. **Backend `.env`**:

   ```
   LIVEKIT_URL=wss://live.skolarbot.com
   LIVEKIT_API_URL=http://127.0.0.1:7880
   LIVEKIT_API_KEY=...                 # as in livekit.yaml
   LIVEKIT_API_SECRET=...
   # Recording (leave out to switch recording off):
   LIVEKIT_RECORDINGS_DIR=/root/skolar-platform/infra/data/recordings
   LIVEKIT_EGRESS_DIR=/out
   LIVEKIT_RECORDER_URL=http://127.0.0.1:3000/staff/classroom-recorder
   # Links in WhatsApp messages (default: <PORTAL_DOMAIN>/student, /parent, /staff):
   PORTAL_DOMAIN=skolarbot.com
   CLASS_REMINDER_MINUTES=15           # 0 turns the reminder off
   ```

   Restart the backend. Online Class now shows **Teach now**, the record
   option, and classes open in the live classroom.

Recordings are MP4 files in `LIVEKIT_RECORDINGS_DIR`, streamed to the class
through short-lived signed links. Plan disk space: roughly 300–600 MB per hour
of class.

## On a developer machine

The steps above are for a Linux school server. On a laptop, two commands do all
of it:

```
bash scripts/app.sh setup-livekit    # once: configs, a key and secret, the .env block
bash scripts/app.sh start livekit    # the media server and the recorder
```

`setup-livekit` generates `infra/livekit/livekit.local.yaml` and
`egress.local.yaml` (both gitignored, as they hold the secret) and appends the
matching `LIVEKIT_*` block to the ERP `.env`. It never overwrites a key that is
already set, so rerunning it is safe. Restart the backend afterwards.

It uses `infra/livekit/docker-compose.local.yml`, which differs from the
production file in ways a laptop needs: a bridge network with published ports
instead of host networking, which on Windows and macOS would leave `:7880`
unreachable; a 20-port UDP range instead of 10,001, which Docker Desktop
publishes in seconds rather than minutes; and no `restart: always`.

The web frontend must be running as well — the recorder loads its layout from
the staff portal's `/staff/classroom-recorder`, reaching it at
`host.docker.internal:3000`, since
`127.0.0.1` inside the recorder's container is the container itself.

## WhatsApp

Messages a school sends first must be **approved templates**. Set up a WhatsApp
Business account (Meta), register the sending number, and create these four
templates (category *Utility*, language as `WHATSAPP_LANG`). Each has the same
four body parameters, in this order:

| Template | Suggested body |
|---|---|
| `class_scheduled` | Online class: {{1}} for {{2}}, {{3}}. Join here: {{4}} |
| `class_reminder` | Reminder: {{1}} for {{2}} starts {{3}}. Join here: {{4}} |
| `class_live` | {{1}} for {{2}} is live {{3}}. Join here: {{4}} |
| `class_cancelled` | The online class {{1}} for {{2}} on {{3}} is cancelled. {{4}} |

`{{1}}` subject and title, `{{2}}` class and section, `{{3}}` when, `{{4}}` the
link (students get the student portal's, parents the parent portal's).

```
WHATSAPP_ACCESS_TOKEN=...              # a permanent system-user token (WHATSAPP_TOKEN also works)
WHATSAPP_PHONE_NUMBER_ID=...           # the number's ID, not the number
WHATSAPP_LANG=en
WHATSAPP_COUNTRY_CODE=91               # for 10-digit numbers in the records
# WHATSAPP_API_URL=...                 # a provider with Meta's payload (360dialog)
# WHATSAPP_TEMPLATE_CLASS_LIVE=...     # if a template was registered under another name
# Communication > WhatsApp (a message the principal writes):
# WHATSAPP_TEMPLATE_NAME=...           # approved template with one body parameter {{1}}; empty = plain text
# WHATSAPP_TEMPLATE_LANG=en
```

The same credentials connect **Communication > WhatsApp**: Send turns on, the
message goes to the mobile numbers on the students', parents' and employees'
records (each number once), and WhatsApp's answer for each send is shown under
Send and in the log. A message a school starts is only delivered outside the
24-hour window as a template, so set `WHATSAPP_TEMPLATE_NAME` to a Utility
template whose body is just `{{1}}`; the principal's text fills it.

Who gets it: every guardian's phone (the guardian record, else their login's)
and each student's own number (`whatsapp`, `phone` or `contact_number` on the
student record, else their login's). Each number once. What happened (sent,
failed and why, no number) is shown to the teacher under the class.

E-mail and SMS are deliberately not used for class notices.

## How it works

- `backend/erp-service/app/api/routes/live_classes.py`: go live, join (token),
  moderation, recording, the board, attendance, LiveKit's webhooks.
- `backend/erp-service/app/class_notices.py`: who is told, and how.
- `backend/erp-service/app/class_reminders.py`: the one-minute sweep that sends
  reminders and closes rooms left live two hours past their end.
- `packages/classroom`: the classroom, the board (Excalidraw) and the
  recording layout, used by the staff, student and parent portals.
- The board travels over LiveKit's data channel: each change as the elements
  that changed, a joiner gets the whole board from the teacher. The teacher's
  board is also saved on the class every few seconds, so a reload picks up.
- Attendance comes from LiveKit's signed join/leave callbacks: every student in
  the section, with time in class.
