// PM2 process file for the Skolar web frontend in production mode (`next start`):
// one app on :3000 serving the website and every ERP portal as a path
// (/student /staff /parent /app /super-admin).
//
// Build it first — `next start` serves a prebuilt .next and will not pick up
// source changes on its own:
//   cd frontend/website && npm run build
// Then:  pm2 start ecosystem.portals.config.js
//
// Derived from ecosystem.dev.config.js rather than repeating its env. That
// duplication is what let this file drift: it used to pin
// NEXT_PUBLIC_API_URL="http://localhost:8000" (which resolves to the *browser's*
// machine, not this host, and is blocked as mixed content on the HTTPS domains)
// and omitted NEXT_PUBLIC_AI_TUTOR_URL entirely, so AI Tutor links fell back to
// localhost:5175. Deriving keeps both files honest.
const dev = require("./ecosystem.dev.config.js");

const PORTALS = ["website"];

module.exports = {
  apps: dev.apps
    .filter((a) => PORTALS.includes(a.name))
    .map((a) => ({
      ...a,
      // Portals the dev config already runs prebuilt keep their "start"; the
      // rest are switched over here.
      args: a.args.replace(/^dev\b/, "start"),
      env: { ...a.env, NODE_ENV: "production" },
    })),
};
