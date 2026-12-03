# Skolar Mobile

React Native (Expo SDK 54) app for the Skolar ERP, serving **students, teachers
and parents** from a single role-adaptive binary.

## Quick start

```bash
cd ERP_SMS/mobile
pnpm install          # must be run from THIS directory, see "Install" below
pnpm start            # then press 'a' for Android, 'i' for iOS
```

Point the app at a different backend without rebuilding:

```bash
EXPO_PUBLIC_API_URL=http://192.168.1.50:8000 pnpm start
```

Demo logins are in [`SERVICES.md`](../../SERVICES.md) — e.g.
`student@demo.skolarbot.com` / `skolar-demo`. Login is rate-limited to **5
attempts per 60s per IP**; a 429 is the limiter, not a bad password.

## Install

This app has its **own** `pnpm-workspace.yaml` and `.npmrc`, so it installs
standalone rather than as a member of the `ERP_SMS` workspace. That is
deliberate:

- React Native assumes a flat `node_modules`. Several Expo packages import
  transitive dependencies they never declare (`@expo/metro-runtime` →
  `whatwg-fetch`, `expo` → `expo-modules-core`, `expo-router` →
  `react-native-css-interop`), which pnpm's isolated store correctly refuses to
  resolve, and Metro then fails to bundle. `node-linker=hoisted` fixes it.
- That setting is per-install. Sharing a workspace root would impose hoisting on
  the six Next.js portals and change how they resolve dependencies.

**Consequence: run `pnpm install` from `ERP_SMS/mobile`, not from `ERP_SMS`.**
The web portals are entirely unaffected — their lockfile and
`pnpm-workspace.yaml` are untouched by this app.

`@skolar/api` is still consumed straight from `../packages/shared-api` via a
`link:` dependency, so the backend contract is shared, not copied.

## Architecture

```
app/                    expo-router, file-based routing
  _layout.tsx           providers: error boundary → query+persist → auth
  index.tsx             THE ROLE GATE — scoped token's role picks the stack
  login.tsx             email/password sign-in
  select-school.tsx     shown when an account has several memberships
  student/ teacher/ parent/   one tab navigator per role
src/
  api/client.ts         transport + the re-auth chain (read this first)
  api/endpoints.ts      v1 endpoint surface over @skolar/api's types
  auth/AuthProvider.tsx session state machine
  auth/storage.ts       expo-secure-store
  queries/hooks.ts      React Query hooks
  components/ui.tsx     Card, StatCard, Badge, EmptyState, ErrorState…
  theme/tokens.ts       mirrors packages/shared-config/tailwind-preset.js
```

### The one thing to understand: authentication

The backend issues **two different tokens**, and only the second one works.

```
POST /api/auth/login              → identity token (no school, no role)
GET  /api/tenancy/memberships/me  → which schools am I in?
POST /api/tenancy/context/switch  → SCOPED token  ← everything needs this
```

Every ERP route rejects an identity token
(`backend/erp-service/app/api/deps.py:42`). School scope lives **only** in the
JWT's `sch` claim — there is no `X-School-Id` header.

Access tokens last **15 minutes**, and `POST /api/auth/refresh` returns an
*identity-only* pair, dropping the school. So refreshing alone leaves you holding
a token every screen rejects. On a 401 the client therefore chains
**refresh → context/switch → retry** (`src/api/client.ts`, `reauthenticate()`).

The web portals instead re-call `switchContext` directly, which works only
because a browser replays the identity cookie. React Native has no cookie jar, so
that approach would log users out every 15 minutes. This is why mobile persists
the refresh token and the chosen school, and the web portals persist neither.

Refresh tokens **rotate**, and the backend revokes the whole family on reuse
(`token_service.py:81-85`) — hence the single-in-flight de-duplication in
`reauthenticate()`. Six parallel queries all 401-ing must produce **one** refresh,
not six.

### Why transport is local

`@skolar/api` is imported for its **types, error envelope and contract** — about
2,000 lines we get for free and never duplicate. But its `apiFetch` is not usable
here: `BASE_URL` is fixed at import from `NEXT_PUBLIC_API_URL` (which only Next
inlines) with a `localhost:8000` fallback that means *the phone itself* on a
device, and there is no setter. It also sends `credentials: "include"`, which is
meaningless without a cookie jar. So `src/api/client.ts` reimplements transport
and nothing else.

## Known limitations

These were backend gaps, not omissions, when this app was written (July 2026);
the handoff that listed them is in git history.

| Missing | Effect |
|---|---|
| Per-student attendance endpoint | **No attendance screen at all** — only school-wide aggregates exist |
| File uploads (anywhere) | No homework photos, profile pictures or attachments |
| Push notifications | Unread counts poll every 60s |
| Password reset | Login tells users to contact their administrator |
| TLS on the API | Cleartext is enabled; **Play Store will reject this** |

Razorpay checkout is stubbed at `src/payments/checkout.ts`. The backend currently
runs `PAYMENT_PROVIDER=simulated`, which the app handles end to end — create
order → verify → invoice marked paid — so the fee flow is fully testable without
credentials. Wiring `react-native-razorpay` needs a dev build; the seam and
instructions are in that file.

## Verification

```bash
pnpm typecheck                          # strict, incl. noUncheckedIndexedAccess
npx expo export --platform android      # proves Metro resolves everything
```

On a device or emulator:

1. Sign in as each demo role → the correct tab bar appears.
2. **Clear the stored access token, then use the app.** The next call 401s, the
   chain re-auths, the screen renders. **No logout.** This is the most important
   test — it is the one the web portals fail.
3. Background the app 20+ minutes, resume → data refetches, no re-login.
4. Airplane mode → cached screens render from the persister.
5. Parent → Fees → Pay now (simulated) → invoice flips to paid.
6. Parent → Messages opens a thread (proves the `limit=100` fix; upstream's
   `limit=200` always 422s).
