import { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { AuthProvider } from "../src/auth/AuthProvider";
import { ErrorBoundary } from "../src/components/ErrorBoundary";
import { bootstrapQueryClient, queryClient } from "../src/query/client";
import { persistOptions } from "../src/query/persist";
import "../global.css";

export default function RootLayout() {
  // Wires onlineManager to NetInfo and focusManager to AppState — RN has no
  // window events for either, so React Query needs them supplied.
  useEffect(() => bootstrapQueryClient(), []);

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <AuthProvider>
            <StatusBar style="dark" />
            <Stack screenOptions={{ headerShown: false }} />
          </AuthProvider>
        </PersistQueryClientProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
