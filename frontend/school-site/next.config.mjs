import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Server-side only — the browser never sees this address. Every school site is
// rendered on this server, so the call to the backend is a same-host hop.
const GATEWAY_URL = process.env.GATEWAY_URL || "http://localhost:8000";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // Asset path, not a URL, and deliberately the same prefix the portal proxies
  // this app under. The editor frames the renderer same-origin (portal
  // /site-canvas/* -> this app), and a framed page asking for "/_next/..."
  // would resolve that against the *portal's* origin and be served the
  // portal's chunks. Emitting "/site-canvas/_next/..." makes the request
  // survive the proxy, and the rewrite below keeps it working for ordinary
  // visitors, who reach this app directly with no proxy in front.
  assetPrefix: "/site-canvas",
  async rewrites() {
    return [
      { source: "/api/:path*", destination: `${GATEWAY_URL}/api/:path*` },
      // Public traffic: undo the assetPrefix, since nothing stripped it.
      { source: "/site-canvas/_next/:path*", destination: "/_next/:path*" },
    ];
  },
  // Every school's site is served by this one app, addressed by subdomain
  // (green-valley.skolarbot.com). In dev there is no wildcard DNS, so the school
  // is taken from ?school=<slug> instead — see lib/site.ts. Both hostnames have
  // to be allowed here or Next 15.5 blocks the /_next/* asset fetches.
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    // A phone or laptop on the same Wi-Fi, opening this machine by its LAN IP.
    "192.168.*.*",
    "10.*.*.*",
    "103.127.28.228",
    "skolarbot.com",
    "*.skolarbot.com",
  ],
  output: "standalone",
  // scripts/build-portals.sh builds into .next-build and swaps it in when done.
  distDir: process.env.NEXT_BUILD_DIR || ".next",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: ["@skolar/ui"],
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
};

export default nextConfig;
