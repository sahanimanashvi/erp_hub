"use client";

/**
 * "The server can't be reached" — said once, in the shell, on whatever page you
 * are standing on.
 *
 * When the API is down (gateway stopped, laptop offline, a route failing at the
 * network layer) every query on the page rejects with `ApiClientError(0)`. Most
 * screens have an error state for a query that answers with a 4xx/5xx, but a
 * request that never lands leaves a lot of them sitting on a skeleton for ever:
 * the Dashboard kept seven shimmering tiles, Students a spinner, Reports and the
 * report card simply nothing — no page told you the backend was gone.
 *
 * Rather than teach fifty screens the same sentence, the shell watches the query
 * cache: as soon as a query fails because the request never reached the server,
 * this banner appears above the page content, with a Retry that refetches
 * everything. The sidebar, top bar and navigation are untouched, so you can keep
 * moving around the portal while it is down, and the banner clears itself the
 * moment a request succeeds again.
 */

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiClientError } from "@skolar/api";
import { CloudOff, RefreshCw } from "lucide-react";

/** True for an error that means "the request never reached the server".
 *
 * `instanceof` alone is not enough: under the dev server the api package can be
 * evaluated in more than one module graph, so the error thrown is not always the
 * same class object this file imported. The shape is what matters — an
 * ApiClientError carries `status`, and 0 is the "never landed" value. */
function isUnreachable(err: unknown): boolean {
  if (err instanceof ApiClientError) return err.status === 0;
  return typeof err === "object" && err !== null && (err as { status?: unknown }).status === 0;
}

export function BackendStatus() {
  const qc = useQueryClient();
  const [down, setDown] = useState(false);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    const cache = qc.getQueryCache();
    const recompute = () =>
      setDown(cache.getAll().some((q) => q.state.status === "error" && isUnreachable(q.state.error)));
    // The cache tells its subscribers about a new query while the page that asked for
    // it is still rendering (useQuery adds the query during render). Setting state
    // there is "Cannot update a component while rendering a different component" — the
    // dev overlay's growing count of issues on every page. So the check runs once the
    // render is over, and a burst of cache events makes one update, not dozens.
    let pending: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (pending === null) pending = setTimeout(() => { pending = null; recompute(); }, 0);
    };
    recompute();
    const unsubscribe = cache.subscribe(schedule);
    const onOffline = () => setDown(true);
    window.addEventListener("offline", onOffline);
    return () => {
      unsubscribe();
      if (pending !== null) clearTimeout(pending);
      window.removeEventListener("offline", onOffline);
    };
  }, [qc]);

  if (!down) return null;

  async function retry() {
    setRetrying(true);
    try {
      await qc.refetchQueries();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div
      role="alert"
      data-testid="backend-unreachable"
      className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700 print:hidden"
    >
      <CloudOff className="h-5 w-5 shrink-0" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">Couldn’t reach the server.</span> This page can’t load or
        save anything until the connection is back — nothing you have already saved is lost.
      </p>
      <button
        type="button"
        data-feedback="off"
        onClick={retry}
        disabled={retrying}
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border border-red-200 bg-white px-3.5 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
      >
        <RefreshCw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} />
        {retrying ? "Retrying…" : "Retry"}
      </button>
    </div>
  );
}
