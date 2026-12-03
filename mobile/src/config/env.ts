/**
 * Runtime configuration.
 *
 * Deliberately NOT reusing @skolar/api's BASE_URL. That module reads
 * `process.env.NEXT_PUBLIC_API_URL` and falls back to "http://localhost:8000"
 * (packages/shared-api/src/client.ts:32-34), with no setter exported. Two ways
 * that breaks us:
 *
 *   - NEXT_PUBLIC_* is inlined by Next's bundler, not Metro, so it is always
 *     undefined here and the fallback always wins.
 *   - On a physical device "localhost" is the phone itself, not the API host.
 *
 * The Flutter attempt died partly on exactly this: a build-time-only, hardcoded
 * URL (Skolar-Ai/student_flutter/lib/api.dart:9) that pointed at a server IP
 * which later changed. So this is an EXPO_PUBLIC_ var with a sane default and
 * no build step required to change it.
 */
const DEFAULT_API_URL = "http://103.127.28.228:8000";

export const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL
).replace(/\/$/, "");

/**
 * The backend's shared paginator caps page size at 100
 * (libs/py-common/skolar_common/pagination.py:21). Anything above returns 422.
 * Some @skolar/api methods hardcode limit=200 and therefore always fail — see
 * src/api/client.ts for which ones we route around.
 */
export const MAX_PAGE_LIMIT = 100;
