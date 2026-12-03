/**
 * Cache persistence, so a cold start on a poor connection still shows the last
 * known dashboard instead of an empty screen. The web portals have no equivalent.
 *
 * Deliberately excludes anything that could leak: query keys are cached, and the
 * auth token lives in SecureStore, never here.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister";
import type { PersistQueryClientOptions } from "@tanstack/react-query-persist-client";

const persister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: "skolar.mobile.queryCache",
  throttleTime: 2_000,
});

export const persistOptions: Omit<PersistQueryClientOptions, "queryClient"> = {
  persister,
  maxAge: 24 * 60 * 60 * 1000,
  // Bump when response shapes change so stale cached data is discarded rather
  // than rendered against new UI.
  buster: "v1",
  dehydrateOptions: {
    shouldDehydrateQuery: (query) => {
      // Only persist successful reads. Errors and in-flight state should not
      // survive a restart — retrying fresh is always the better default.
      if (query.state.status !== "success") return false;

      // Unread counters are cheap to refetch and look wrong when stale.
      const key = String(query.queryKey[0] ?? "");
      return key !== "unread";
    },
  },
};
