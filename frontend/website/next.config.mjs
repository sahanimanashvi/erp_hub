import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Where the API gateway actually listens. Server-side only — the browser never
// sees this address.
// Fallback for a bare `next dev`: the local backend. Builds and pm2 always set it
// (ecosystem.dev.config.js); a server IP here sent unconfigured dev runs to it.
const GATEWAY_URL = process.env.GATEWAY_URL || "http://localhost:8000";

/**
 * One origin (NEXT_PUBLIC_SINGLE_ORIGIN=1, set in ecosystem.dev.config.js).
 *
 * This site becomes the platform's only public door: every other app is a path
 * on this host, built to serve under that path, listening on 127.0.0.1, and
 * proxied from here. The browser never sees another port.
 *
 * Off (the default), none of this exists and each app keeps its own subdomain.
 */
const SINGLE_ORIGIN = process.env.NEXT_PUBLIC_SINGLE_ORIGIN === "1";
// Each app as THIS server reaches it. *_UPSTREAM overrides one (a second local
// stack on other ports); the default is the app's usual port on this machine.
const up = (name, port) => process.env[`${name}_UPSTREAM`] || `http://127.0.0.1:${port}`;
const APPS = [
  ["/ai-lab", up("AI_LAB", 3007)],
  // The Skolar AI teacher app, and the Skolar AI student app.
  ["/master", up("MASTER", 5178)],
  ["/ai-tutor", up("AI_TUTOR", 5175)],
];
const SKOLAR_AI_API = up("SKOLAR_AI_API", 8088);
// Skolar Kids (the skolar-bot repo): plain files on a static server, served at
// its root, so unlike the apps above the /kids prefix is stripped on the way.
const KIDS = up("KIDS", 4009);
// SCHOOL_SITE_URL is the name the principal portal read when it was its own app.
const SCHOOL_SITE = process.env.SCHOOL_SITE_URL || up("SCHOOL_SITE", 3006);
// The subdomains these apps had before, sent on to their paths so old links,
// bookmarks and installed home-screen icons keep working. Reaches this site
// only once each name's proxy host forwards here (infra/nginx/README.md).
const DOMAIN = process.env.NEXT_PUBLIC_PORTAL_DOMAIN || "skolarbot.com";
// With every school at its own address (NEXT_PUBLIC_SCHOOL_SUBDOMAINS=1),
// admin.<domain> is the super admin console's home, not an old name to leave.
const SCHOOL_SUBDOMAINS = process.env.NEXT_PUBLIC_SCHOOL_SUBDOMAINS === "1";
const OLD_HOSTS = [
  ["student", "/student"],
  ["staff", "/staff"],
  ["parent", "/parent"],
  ["app", "/app"],
  ...(SCHOOL_SUBDOMAINS ? [] : [["admin", "/super-admin"]]),
  // Not student-ai.: it is the Skolar AI backend's public host, which the
  // Android app's tutor and smart board call; it keeps its own proxy host.
];

function singleOriginRewrites() {
  return [
    // Skolar AI's own API, before the app catch-alls below.
    { source: "/master/api/:path*", destination: `${SKOLAR_AI_API}/:path*` },
    { source: "/ai-tutor/api/:path*", destination: `${SKOLAR_AI_API}/:path*` },
    // The Vite apps' base is "/master/". A request for "/master" arrives here
    // without the slash (Next drops a trailing slash with a redirect), so ask
    // for the slash upstream rather than bouncing the browser back and forth.
    { source: "/master", destination: `${APPS.find(([p]) => p === "/master")[1]}/master/` },
    { source: "/ai-tutor", destination: `${APPS.find(([p]) => p === "/ai-tutor")[1]}/ai-tutor/` },
    ...APPS.map(([p, to]) => ({ source: `${p}/:path*`, destination: `${to}${p}/:path*` })),
    { source: "/kids/:path+", destination: `${KIDS}/:path+` },
  ];
}

/**
 * The school-site renderer, for the principal portal's website editor.
 *
 * The editor canvas (/site-canvas) is framed from this origin so the editor
 * holds a real Document: it measures blocks for its overlays, edits inline and
 * lets a native drag cross into the frame — none of which a cross-origin frame
 * permits. The browser sends this origin's cookies here and the proxy forwards
 * them; the renderer never reads them, and holds only a read-only preview
 * token, which is why a script in it reaching the editor's DOM is acceptable.
 *
 * The read-only previews (/site-preview: template gallery, page list, "open in
 * a new tab") are a separate path although the destination is the same: the
 * canvas needs scripts, these frames are sandboxed without them. They used to
 * be framed from an address the BROWSER resolved, which was never set, so every
 * preview pointed at the viewer's own localhost:3006; proxying here has this
 * server, which can reach the renderer, resolve it.
 */
function schoolSiteRewrites() {
  return [
    { source: "/site-canvas/:path*", destination: `${SCHOOL_SITE}/:path*` },
    { source: "/site-preview", destination: `${SCHOOL_SITE}/` },
    { source: "/site-preview/:path*", destination: `${SCHOOL_SITE}/:path*` },
  ];
}

/**
 * The ERP portals served by this app (app/(super-admin) etc.) and the headers
 * each sent as its own app; the website's own pages send none.
 *
 * `frame-ancestors 'none'` (and X-Frame-Options for older browsers) stops any
 * page framing a portal's destructive controls behind an invisible overlay; the
 * rest of the CSP is not `default-src 'self'` because Next injects inline
 * bootstrap scripts and styles. Permissions-Policy hands the camera and
 * microphone only to the portals with a live classroom.
 */
// The in-page Jitsi room (Live Classes, Meetings, Virtual Classroom) is a
// cross-origin frame: "(self)" alone denied it the camera and microphone without
// the browser ever asking, "permission not granted" (Student BUG-006).
const JITSI = '"https://meet.jit.si"';
const PORTALS = [
  // Not /admin: that is this site's own marketing page. Nothing in this console
  // uses a camera, microphone or location.
  ["/super-admin", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"],
  // Camera, microphone and screen sharing for the live classroom.
  ["/parent", `camera=(self ${JITSI}), microphone=(self ${JITSI}), display-capture=(self ${JITSI}), geolocation=(), payment=(), usb=()`],
  ["/student", `camera=(self ${JITSI}), microphone=(self ${JITSI}), display-capture=(self ${JITSI}), geolocation=(), payment=(), usb=()`],
  // ...and location for a bus driver's My Bus Route page.
  ["/staff", `camera=(self ${JITSI}), microphone=(self ${JITSI}), display-capture=(self ${JITSI}), geolocation=(self), payment=(), usb=()`],
  // The principal portal: only the Virtual Classroom's Jitsi room uses a
  // camera or microphone. Location only for School Profile's "Use my current
  // location", which asks only when it is pressed (sheet round 10, BUG-68):
  // "(self)", the portal's own pages and no frame.
  ["/app", `camera=(${JITSI}), microphone=(${JITSI}), display-capture=(${JITSI}), geolocation=(self), payment=(), usb=()`],
];

// Portals one of this site's own pages frames: the principal portal's office
// pages open inside the staff portal's School office (lib/office-frame.ts). Same
// origin only, so no other site can frame them any more than before.
const FRAMED_BY_SELF = new Set(["/app"]);

/**
 * script-src for the portals, and why it is not stricter.
 *
 * The portals keep the access token in localStorage, so a script injected into
 * a portal page can read it. The strict policy — `script-src 'nonce-…'
 * 'strict-dynamic'` — needs a fresh nonce per request: a middleware that sets
 * it, and every portal page rendered dynamically so Next can stamp the nonce on
 * its inline `self.__next_f.push(…)` bootstrap scripts. That is a rendering
 * change across every portal, not a header, so it is not done here. Without a
 * nonce Next's inline scripts need 'unsafe-inline', and this is the narrowest
 * policy that leaves the portals working:
 *
 *  - 'self' + 'unsafe-inline' (Next's bootstrap). No other origin, so an
 *    injection cannot pull in `<script src="//evil/x.js">`.
 *  - no 'unsafe-eval' outside `next dev` (React Refresh needs it there).
 *  - script-src-attr 'none': no inline event-handler ATTRIBUTES at all
 *    (`<img src=x onerror=…>`, the usual payload once markup is injected).
 *    React never emits them — it attaches listeners itself — so nothing of ours
 *    breaks. Browsers without script-src-attr fall back to script-src.
 *  - the parent portal also loads Razorpay's checkout script (lib/pay.ts).
 *
 * The real fix for the reported XSS is elsewhere (values escaped on the server;
 * server-rendered documents shown in sandboxed, script-less frames); this is
 * the second line. connect-src / img-src are left open: the portals talk to
 * Jitsi, Razorpay and image hosts, and closing them needs a tested inventory.
 */
const DEV = process.env.NODE_ENV !== "production";
const SCRIPT_EXTRA = { "/parent": ["https://checkout.razorpay.com", "https://*.razorpay.com"] };

function portalHeaders() {
  const csp = (path, ancestors) => [
    `frame-ancestors ${ancestors}`,
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    ["script-src 'self' 'unsafe-inline'", ...(DEV ? ["'unsafe-eval'"] : []), ...(SCRIPT_EXTRA[path] ?? [])].join(" "),
    "script-src-attr 'none'",
  ].join("; ");
  const portals = PORTALS.map(([path, permissions]) => ({
    source: `${path}/:path*`,
    headers: [
      { key: "Content-Security-Policy", value: csp(path, FRAMED_BY_SELF.has(path) ? "'self'" : "'none'") },
      { key: "X-Frame-Options", value: FRAMED_BY_SELF.has(path) ? "SAMEORIGIN" : "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      { key: "Permissions-Policy", value: permissions },
    ],
  }));
  // The sign-in pages and the admission form (middleware.ts serves them under
  // these names): a form is what a clickjacking page frames, and they use no
  // camera, location or script from anywhere else. Matched on the address the
  // browser asked for.
  const signIn = ["/login", "/forgot-password", "/reset-password", "/apply"].map((path) => ({
    source: path,
    headers: [
      { key: "Content-Security-Policy", value: csp(path, "'none'") },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    ],
  }));
  return [...portals, ...signIn];
}

function singleOriginRedirects() {
  return [
    // Every link inside Skolar Kids is relative, so its pages must be opened
    // under /kids/. Next answers "/kids/" by dropping the slash, which would
    // resolve them against the site root; naming the front page keeps them in.
    { source: "/kids", destination: "/kids/index.html", permanent: false },
    // The teacher app lived under the staff host's /teacher-ai/ (nginx).
    { source: "/teacher-ai/:path*", has: [{ type: "host", value: `staff.${DOMAIN}` }], destination: `https://${DOMAIN}/master/:path*`, permanent: false },
    // Everything but /api, which the /api rewrite below serves on the old name as
    // it is: the Android app calls https://app.skolarbot.com/api (its default
    // API base), and a redirect would turn its POSTs into GETs at /app/api.
    ...OLD_HOSTS.map(([sub, p]) => ({
      source: "/:path((?!api(?:/|$)).*)",
      has: [{ type: "host", value: `${sub}.${DOMAIN}` }],
      destination: `https://${DOMAIN}${p}/:path`,
      // Temporary: a 301 is cached for good, and these names may be reused.
      permanent: false,
    })),
  ];
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Hide the floating Next.js dev-tools indicator (the "N" badge).
  devIndicators: false,
  // Portals are served over HTTPS on their own subdomain, so a browser blocks
  // any direct call to the gateway's plain-HTTP origin as mixed content. Proxy
  // /api through this server instead: the browser stays same-origin (no mixed
  // content, no CORS preflight) and the hop to the gateway happens server-side.
  // Array form == afterFiles, so a portal's own app/api/* route still wins.
  async redirects() {
    return SINGLE_ORIGIN ? singleOriginRedirects() : [];
  },
  async headers() {
    // The /site-preview sandbox is set in middleware.ts (schoolSiteProxy): Next
    // drops these headers on a rewrite to another server.
    return portalHeaders();
  },
  async rewrites() {
    return [
      ...(SINGLE_ORIGIN ? singleOriginRewrites() : []),
      ...schoolSiteRewrites(),
      // The backend's aggregated health probe (super-admin's dashboard) lives at
      // the gateway root, outside /api; this gives it an /api-prefixed alias.
      // Before the /api catch-all: Next matches rewrites in order.
      { source: "/api/platform-health", destination: `${GATEWAY_URL}/health` },
      { source: "/api/:path*", destination: `${GATEWAY_URL}/api/:path*` },
    ];
  },
  // Dev-server asset requests are cross-origin whenever the page is opened by
  // anything other than localhost — the server's own IP or a public domain.
  // Next 15.5 blocks those /_next/* fetches unless the host is listed here.
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    // A phone or laptop on the same Wi-Fi, opening this machine by its LAN IP.
    "192.168.*.*",
    "10.*.*.*",
    "103.127.28.228",
    "skolarbot.com",
    "*.skolarbot.com",
    "*.xenocipher.com",
    "*.xenochiper.com",
  ],
  // Lean, self-contained production server for Docker. NEXT_STANDALONE=0 skips
  // it for a plain `next build && next start`: on Windows without Developer Mode
  // the standalone copy fails creating pnpm's symlinks (EPERM), and that server
  // never uses it anyway.
  output: process.env.NEXT_STANDALONE === "0" ? undefined : "standalone",
  // scripts/build-portals.sh builds into .next-build and swaps it in when done.
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  // Trace workspace deps from the monorepo root (pnpm symlinks).
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: ["@skolar/ui", "@skolar/api"],
  experimental: {
    optimizePackageImports: ["lucide-react", "framer-motion"],
    // The sign-in and each portal are separate root layouts (app/(school), app/(student),
    // ...), so an unknown address gets app/global-not-found.tsx.
    globalNotFound: true,
    // Every portal's API call and page passes through this proxy on one origin,
    // and the default 30s cuts off the slow ones (AI answers, big exports).
    ...(SINGLE_ORIGIN ? { proxyTimeout: 300_000 } : {}),
  },
};

export default nextConfig;
