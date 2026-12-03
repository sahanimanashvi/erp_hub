import type { Page } from "./types";

/**
 * The largest page the API will serve — `MAX_LIMIT` in
 * skolar_common/pagination.py, where `limit` is declared `le=100`.
 *
 * Asking for more is not a bigger page, it is a 422: the request fails
 * validation and the caller gets nothing back. Screens that wanted "everything"
 * had been passing 500 and silently receiving an empty list, which read on the
 * page as a school with no students and no invoices, and left every export
 * button disabled because the array it checked was empty.
 */
export const MAX_PAGE = 100;

/** Safety ceiling, so a caller can never spin through an unbounded table. */
const DEFAULT_CAP = 5000;

/**
 * Read every row of a paginated endpoint.
 *
 * Prefer this over a single large page wherever the result is presented as
 * complete — "all enrolled students", "across all invoices". Capping at
 * MAX_PAGE instead would work today and quietly truncate the export the day a
 * school passes 100 rows, which is worse than failing: nothing on screen would
 * say the file was short.
 */
export async function fetchAllPages<T>(
  fetchPage: (limit: number, offset: number) => Promise<Page<T>>,
  cap: number = DEFAULT_CAP,
): Promise<Page<T>> {
  const first = await fetchPage(MAX_PAGE, 0);
  const total = first.meta?.total ?? first.items.length;
  const wanted = Math.min(total, cap);
  if (first.items.length >= wanted) {
    return { ...first, items: [...first.items], meta: { ...first.meta, total } };
  }

  // The first page tells us how many there are, so the rest can be asked for
  // together instead of one after another. This used to walk the table a page
  // at a time, each request waiting for the one before it: on a school with
  // 2,000 students that is twenty round trips in series before the list can be
  // drawn, and on a phone that is most of the wait. The app has always fetched
  // its pages this way (`_allPages` in erp_api.dart); the web was the odd one.
  const offsets: number[] = [];
  for (let offset = first.items.length; offset < wanted; offset += MAX_PAGE) {
    offsets.push(offset);
  }

  // Bounded, so "everything" on a large table does not open fifty sockets at
  // once and get itself throttled.
  const CONCURRENCY = 6;
  const pages: Page<T>[] = new Array(offsets.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, offsets.length) }, async () => {
      for (let i = next++; i < offsets.length; i = next++) {
        pages[i] = await fetchPage(MAX_PAGE, offsets[i]!);
      }
    }),
  );

  const items = [...first.items];
  for (const page of pages) {
    // A page that comes back empty means the table ended earlier than `total`
    // claimed; the ones after it are empty too, so stop rather than stitch
    // gaps into the result.
    if (!page?.items.length) break;
    items.push(...page.items);
  }

  return { ...first, items, meta: { ...first.meta, total } };
}
