# syntax=docker/dockerfile:1.7
# The website (every portal is a path on it) and the school-site renderer, built
# once from the pnpm workspace; each final stage is that app's standalone server
# only. Build context: the repository root.
#
#   docker build -f deploy/web.Dockerfile --target website .
#   docker build -f deploy/web.Dockerfile --target school-site .

FROM node:24-bookworm-slim AS build
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 CI=1
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages packages
COPY frontend frontend
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@skolar/website..." --filter "@skolar/school-site..."

# Inlined into the browser bundle at build time (NEXT_PUBLIC_*), so these are
# build arguments; compose.yaml passes them from .env. Changing one = rebuild.
ARG PUBLIC_DOMAIN=skolarbot.com
ARG ADMIN_SUBDOMAIN=admin
ARG SCHOOL_SUBDOMAINS=1
# off: a school's address is its ERP only (sign-in and portals); every other
# path opens the sign-in instead of the school's public website.
ARG SCHOOL_SITE_PROXY=off
ENV NODE_ENV=production \
    SCHOOL_SITE_PROXY=$SCHOOL_SITE_PROXY \
    GATEWAY_URL=http://backend:8000 \
    SCHOOL_SITE_UPSTREAM=http://school-site:3006 \
    NEXT_PUBLIC_SINGLE_ORIGIN=1 \
    NEXT_PUBLIC_PORTAL_DOMAIN=$PUBLIC_DOMAIN \
    NEXT_PUBLIC_ADMIN_SUBDOMAIN=$ADMIN_SUBDOMAIN \
    NEXT_PUBLIC_SCHOOL_SUBDOMAINS=$SCHOOL_SUBDOMAINS \
    NEXT_PUBLIC_API_URL= \
    NEXT_PUBLIC_DEV_AUTOLOGIN=0 \
    NEXT_PUBLIC_STUDENT_URL=/student \
    NEXT_PUBLIC_TEACHER_URL=/staff \
    NEXT_PUBLIC_PARENT_URL=/parent \
    NEXT_PUBLIC_PRINCIPAL_URL=/app \
    NEXT_PUBLIC_SUPER_ADMIN_URL=/super-admin \
    NEXT_PUBLIC_WEBSITE_URL= \
    NODE_OPTIONS=--max-old-space-size=3072
# Retried: next/font fetches Google Fonts during the build, and one bad answer
# from Google failed a whole deploy once.
RUN cd frontend/website && for try in 1 2 3; do node_modules/.bin/next build && exit 0; sleep 10; done; exit 1
RUN cd frontend/school-site && NEXT_PUBLIC_WEBSITE_URL=https://$PUBLIC_DOMAIN node_modules/.bin/next build \
 && mkdir -p public

# ── runtime images: the standalone server, its static files, nothing else ──
FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0
WORKDIR /srv
USER node

FROM runtime AS website
COPY --from=build --chown=node:node /repo/frontend/website/.next/standalone ./
COPY --from=build --chown=node:node /repo/frontend/website/.next/static ./frontend/website/.next/static
COPY --from=build --chown=node:node /repo/frontend/website/public ./frontend/website/public
ENV PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/login',{redirect:'manual'}).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "frontend/website/server.js"]

FROM runtime AS school-site
COPY --from=build --chown=node:node /repo/frontend/school-site/.next/standalone ./
COPY --from=build --chown=node:node /repo/frontend/school-site/.next/static ./frontend/school-site/.next/static
COPY --from=build --chown=node:node /repo/frontend/school-site/public ./frontend/school-site/public
ENV PORT=3006
EXPOSE 3006
CMD ["node", "frontend/school-site/server.js"]
