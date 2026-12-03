// PM2 process file for native (non-Docker) development.
// Infra (postgres/redis/minio/mqtt) runs separately via infra/docker-compose.yml.
// Start with:  pm2 start ecosystem.dev.config.js

// Paths are overridable so the same file runs on a developer machine, where the
// checkout lives elsewhere and there is one shared venv rather than a per-service
// one. Defaults are the production server's layout, so prod is unchanged.
//   SKOLAR_ROOT   absolute path to ERP_SMS      (default: the prod checkout)
//   SKOLAR_PY     python interpreter, relative to each service's cwd or absolute
//   GLOBAL_IP     public address the browser uses to reach this host
const ROOT = process.env.SKOLAR_ROOT || "/root/skolar-platform/ERP_SMS";
const PY = process.env.SKOLAR_PY || ".venv/bin/python";
// Baked into NEXT_PUBLIC_* at build/dev time, so it must be the address the
// *browser* can reach — not localhost, which would resolve to the viewer's own
// machine. Overridable because the checkout now runs on more than one host.
const GLOBAL_IP = process.env.GLOBAL_IP || "103.127.28.228";

// Public HTTPS names, terminated by nginx-proxy-manager and forwarded to the
// ports below. Set PORTAL_SCHEME=http + PORTAL_DOMAIN='' to fall back to
// addressing portals directly by IP:port (no reverse proxy).
const DOMAIN = process.env.PORTAL_DOMAIN ?? "skolarbot.com";
const url = (sub, port) =>
  DOMAIN ? `https://${sub ? sub + "." : ""}${DOMAIN}` : `http://${GLOBAL_IP}:${port}`;

// One frontend. The website app (frontend/website, :3000) serves the site and
// every ERP portal as a path — student /student, staff /staff, parent /parent,
// principal /app, super-admin /super-admin — so their cross-links are paths,
// right on any host (live, localhost or a LAN IP).
//
// One origin (on by default). The website is then also the door to the apps it
// does not contain: AI Lab /ai-lab, Skolar AI teacher /master and student
// /ai-tutor are built to serve under those paths, listen on 127.0.0.1 only and
// are proxied by the website (frontend/website/next.config.mjs), which also
// sends the portals' old subdomains to their paths. SINGLE_ORIGIN=0 puts those
// apps back on their own hosts; the portals stay paths either way.
// Skolar-Ai/ecosystem.skolar.config.js reads the same switch: flip both together
// (deploy.sh rebuilds everything when it changes).
const SINGLE_ORIGIN = (process.env.SINGLE_ORIGIN ?? "1") === "1";
// Apps the website proxies to listen here only; nothing outside reaches them.
const host = (app) => (SINGLE_ORIGIN && app !== "website" && app !== "school-site" ? " -H 127.0.0.1" : "");

const PORTAL_URLS = { website: "", student: "/student", teacher: "/staff", parent: "/parent", principal: "/app", superAdmin: "/super-admin" };
// Where links to the marketing site must stay absolute: the school sites run on
// each school's own subdomain, not on the one origin.
const PUBLIC_SITE = url("", 3000);

// The Skolar-Ai apps (Skolar-Ai/ecosystem.skolar.config.js), as the public reach
// them. Inlined at build time, so a portal built without these links to nothing:
// the student portal's Skolar AI button fell back to its own /tutor, and the
// website's Try buttons pointed at localhost. The teacher app has no subdomain;
// nginx serves it under the staff host (infra/nginx/server_proxy.conf).
const AI_URLS = SINGLE_ORIGIN
  ? { student: "/ai-tutor", parent: url("parent-ai", 5173), teacher: "/master" }
  : {
      student: url("student-ai", 5175),
      parent: url("parent-ai", 5173),
      teacher: DOMAIN ? `${url("staff", 3002)}/teacher-ai/` : `http://${GLOBAL_IP}:5178`,
    };
// Read by every portal; unset off, so the portals keep their built-in default
// (ailab.skolarbot.com, the lab's own deployment).
// Every school at its own address (docs/school-subdomains.md): SCHOOL_SUBDOMAINS=1
// in the environment pm2 and deploy.sh run in, and in backend/.env for the
// backend. Needs SINGLE_ORIGIN: a school's portals are paths on its address.
const SCHOOL_SUBDOMAINS = SINGLE_ORIGIN && process.env.SCHOOL_SUBDOMAINS === "1";
const ONE_ORIGIN_ENV = SINGLE_ORIGIN
  ? {
      NEXT_PUBLIC_SINGLE_ORIGIN: "1", NEXT_PUBLIC_PORTAL_DOMAIN: DOMAIN, NEXT_PUBLIC_AI_LAB_URL: "/ai-lab", NEXT_PUBLIC_KIDS_URL: "/kids",
      ...(SCHOOL_SUBDOMAINS ? { NEXT_PUBLIC_SCHOOL_SUBDOMAINS: "1" } : {}),
    }
  : {};

// The whole backend now runs as ONE process on a single port. backend/server.py
// loads every service's routes in-process and serves them together, replacing
// the old gateway + 9 per-service uvicorns (ports 8000-8009). All *_SERVICE_URL
// values below point back at this same port, so the few inter-service calls
// (analytics -> erp/lms/comm/payment/tenancy, tenancy -> auth) loop back in.
const backend = (port) => ({
  name: "backend",
  cwd: `${ROOT}/backend`,
  // `python -m uvicorn` rather than the uvicorn console script: the script's
  // shebang bakes in an absolute path, which breaks whenever the checkout moves.
  script: PY,
  // No --reload: the reloader spawns a file-watcher plus a worker. Code changes
  // now need an explicit `pm2 restart backend` (~3s) instead of self-reloading.
  args: `-m uvicorn server:app --host 0.0.0.0 --port ${port}`,
  interpreter: "none",
  autorestart: true,
  max_restarts: 10,
  // On a cold boot pm2 starts as soon as the Docker *daemon* is up, which can be
  // before postgres/redis inside their containers accept connections. Without a
  // delay the restarts burn through in seconds and the service stays dead; 3s
  // comfortably covers container startup.
  restart_delay: 3000,
  // Everything the backend needs (DB, redis, JWT, etc.) is inherited from the
  // environment pm2 was started in; only the service-to-service URLs are pinned
  // here, so an inherited localhost:800x from a previous multi-port setup can't
  // send an inter-service call to a port that no longer exists.
  env: {
    AUTH_SERVICE_URL: `http://localhost:${port}`,
    TENANCY_SERVICE_URL: `http://localhost:${port}`,
    ERP_SERVICE_URL: `http://localhost:${port}`,
    LMS_SERVICE_URL: `http://localhost:${port}`,
    AI_SERVICE_URL: `http://localhost:${port}`,
    TUTOR_SERVICE_URL: `http://localhost:${port}`,
    COMM_SERVICE_URL: `http://localhost:${port}`,
    PAYMENT_SERVICE_URL: `http://localhost:${port}`,
    ANALYTICS_SERVICE_URL: `http://localhost:${port}`,
  },
});

// Long-running background worker (no port). Same venv as the service it lives
// in, run as a module so relative imports resolve.
//
// It goes through a shell to put backend/.env into the environment first.
// BaseServiceSettings reads `env_file: ".env"` relative to the working
// directory, and a worker's cwd is its own service directory, which has no
// .env - so run directly it starts with nothing set and pydantic stops it on
// the first required field ("jwt_secret_key Field required"). The services
// above do not need this: server.py loads backend/.env itself.
const worker = (name, dir, module) => ({
  name,
  cwd: `${ROOT}/backend/${dir}`,
  script: "/usr/bin/bash",
  // PY is relative to ERP_SMS (pm2 resolves `script` against the config file);
  // inside the shell the cwd is the service directory, so spell it out.
  args: ["-c", `set -a; [ -f ${ROOT}/backend/.env ] && . ${ROOT}/backend/.env; set +a; exec ${PY.startsWith("/") ? PY : `${ROOT}/${PY}`} -m ${module}`],
  interpreter: "none",
  autorestart: true,
  max_restarts: 10,
  // Same cold-boot race as the services above — it consumes the event bus.
  restart_delay: 3000,
});

// mode "dev" keeps HMR (instant edits, ~0.5-1GB each); "start" serves a prebuilt
// app (~10x less memory, but every change needs `npm run build` first, and the
// NEXT_PUBLIC_* values below are baked in at build time rather than read here).
//
// Default is "start" because `next dev` compiles each route the first time it is
// requested, and the visitor waits for it: a cold /udise on the principal portal
// took 7.2s, /medical-room 2.9s, against ~0.2s once warm. That cost is per route
// per server restart, so on a browsed-not-edited server it never amortises. A
// prebuilt app has already paid it. Set PORTAL_MODE=dev to get HMR back while
// working on a portal — and note deploy.sh asks pm2 (not this file) which mode an
// app is actually in, so flipping this alone won't rebuild an already-running one.
const PORTAL_MODE = process.env.PORTAL_MODE || "start";
const portal = (name, dir, port, extraEnv = {}, mode = PORTAL_MODE) => ({
  name,
  cwd: `${ROOT}/frontend/${dir}`,
  script: "node_modules/.bin/next",
  args: `${mode} -p ${port}${host(name)}`,
  interpreter: "none",
  autorestart: true,
  max_restarts: 10,
  env: {
    ...ONE_ORIGIN_ENV,
    NODE_ENV: mode === "start" ? "production" : "development",
    // Server-side target the /api rewrite forwards to. The single-port backend
    // runs on this host at :8000, so point there by default; override with a
    // GATEWAY_URL env var to aim a dev portal at a remote/staging backend.
    GATEWAY_URL: process.env.GATEWAY_URL || "http://localhost:8000",
    // Empty == same-origin: the client builds relative "/api/..." URLs and the
    // rewrite in next.config.mjs forwards them to the gateway server-side. An
    // absolute http:// address here would be blocked as mixed content on the
    // HTTPS subdomains, and it breaks whichever host you are NOT on.
    NEXT_PUBLIC_API_URL: "",
    // Dev-only. When "1" the principal portal (the only one that reads this —
    // see frontend/website/portals/principal/lib/auth.tsx) skips its login page entirely and
    // boots straight into an authenticated session as principal@greenvalley.edu,
    // so ANY visitor to app.skolarbot.com lands inside the school as principal.
    // Its own comment says "Never enable in prod". Must stay "0" on this host.
    NEXT_PUBLIC_DEV_AUTOLOGIN: "0",
    // Cross-portal links use the public HTTPS names so a signed-in user is never
    // bounced from https:// down to a plain-http host.
    NEXT_PUBLIC_STUDENT_URL: PORTAL_URLS.student,
    NEXT_PUBLIC_TEACHER_URL: PORTAL_URLS.teacher,
    NEXT_PUBLIC_PARENT_URL: PORTAL_URLS.parent,
    NEXT_PUBLIC_PRINCIPAL_URL: PORTAL_URLS.principal,
    NEXT_PUBLIC_SUPER_ADMIN_URL: PORTAL_URLS.superAdmin,
    // Website portal doubles as the "choose your login" hub the portals link back to.
    NEXT_PUBLIC_WEBSITE_URL: PORTAL_URLS.website,
    ...extraEnv,
  },
});

module.exports = {
  apps: [
    // Single-port backend: every service in one process on 8000.
    backend(8000),

    // Feature-store consumer: subscribes to the event bus and folds events into
    // student_profiles. Without it the materialised store silently goes stale —
    // /profile and /early-warning keep serving, just with frozen data.
    worker("analytics-consumer", "analytics-service", "app.consumer"),

    // The site and every ERP portal, prebuilt (PORTAL_MODE above) — rebuild with
    // `npm run build` after edits, or deploy.sh does it on the next push.
    portal("website", "website", 3000, {
      // The site's product pages open the Skolar-Ai apps (lib/product-demos.ts).
      NEXT_PUBLIC_EDUAI_STUDENT_URL: AI_URLS.student,
      NEXT_PUBLIC_EDUAI_PARENT_URL: AI_URLS.parent,
      NEXT_PUBLIC_EDUAI_TEACHER_URL: AI_URLS.teacher,
      // The student portal's "Learn with AI" (its top bar's Skolar AI button reads
      // NEXT_PUBLIC_EDUAI_STUDENT_URL); both open the study app signed in.
      NEXT_PUBLIC_AI_TUTOR_URL: AI_URLS.student,
      // The staff portal's Skolar AI frame.
      NEXT_PUBLIC_TEACHER_AI_URL: AI_URLS.teacher,
    }),

    // Public school websites. Not a portal — one app serves EVERY school's site,
    // picking the school from the request's subdomain (green-valley.skolarbot.com).
    // nginx sends every unmatched subdomain here; the exact-match hosts above keep
    // the portals' own subdomains off it. Runs prebuilt like the rest: it is the
    // most public-facing app on the box, so per-route dev compilation would be
    // paid by actual visitors.
    portal("school-site", "school-site", 3006, {
      // The "coming soon" card links back to Skolar's marketing site.
      NEXT_PUBLIC_WEBSITE_URL: PUBLIC_SITE,
    }, "start"),

    // Skolar AI Labs (ai-lab/ at the repo root), served as /ai-lab on one origin.
    // Only then: off, the portals open the lab's own deployment at
    // ailab.skolarbot.com, which is not run from this checkout. Its data is a
    // SQLite file beside its schema (ai-lab/prisma/dev.db), created and seeded by
    // deploy.sh on first install. No OPENAI_API_KEY here: its assistant then uses
    // the built-in offline tutor; put a key in ai-lab/.env to use a model.
    ...(SINGLE_ORIGIN ? [{
      name: "ai-lab",
      cwd: `${ROOT}/../ai-lab`,
      script: "node_modules/.bin/next",
      args: `start -p 3007${host("ai-lab")}`,
      interpreter: "none",
      autorestart: true,
      max_restarts: 10,
      env: {
        NODE_ENV: "production",
        DATABASE_URL: "file:./dev.db",
        // Build-time too: deploy.sh exports NEXT_PUBLIC_* from here before building.
        NEXT_PUBLIC_AI_LAB_BASE_PATH: "/ai-lab",
      },
    }] : []),
  ],
};
