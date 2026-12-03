/**
 * React Query configured for mobile.
 *
 * Defaults match the web portals (frontend/parent/app/providers.tsx: retry 1,
 * staleTime 30s) so cache behaviour is consistent. Two things differ:
 *
 *   - refetchOnWindowFocus is ON. Web sets it false; on a phone "focus" means
 *     the user just came back to the app, which is exactly when stale data
 *     should refresh.
 *   - onlineManager/focusManager are wired to NetInfo and AppState, which RN
 *     needs explicitly — there is no window to listen to.
 */
import { AppState, type AppStateStatus } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import { QueryClient, focusManager, onlineManager } from "@tanstack/react-query";
import { ApiClientError } from "@skolar/api";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 24 * 60 * 60 * 1000, // survives a cold start via the persister
      refetchOnWindowFocus: true,
      retry: (failureCount, error) => {
        // 4xx means the request was wrong, not unlucky — retrying just burns
        // battery. 401 is special: the transport already re-authed and retried
        // once, so if it still 401s the session is genuinely gone.
        if (error instanceof ApiClientError && error.status >= 400 && error.status < 500) {
          return false;
        }
        return failureCount < 1;
      },
    },
    mutations: { retry: 0 },
  },
});

/** Call once at app start. Returns a teardown for the listeners. */
export function bootstrapQueryClient(): () => void {
  // setEventListener returns void; query-core owns the unsubscribe returned by
  // the setup function and calls it when the manager is torn down.
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      setOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
    }),
  );

  const sub = AppState.addEventListener("change", (status: AppStateStatus) => {
    focusManager.setFocused(status === "active");
  });

  return () => sub.remove();
}
