/**
 * Wraps each role's stack. Prevents a student's deep link from rendering the
 * teacher tree if a session changes role after a school switch.
 */
import type { ReactNode } from "react";
import { Redirect } from "expo-router";
import { View } from "react-native";
import { useAuth } from "../auth/AuthProvider";
import type { SupportedRole } from "../api/contract-check";
import { Spinner } from "./ui";

export function RoleGuard({ allow, children }: { allow: SupportedRole; children: ReactNode }) {
  const { status, role } = useAuth();

  if (status === "loading") {
    return (
      <View className="flex-1 bg-white">
        <Spinner />
      </View>
    );
  }
  if (status === "unauthenticated") return <Redirect href="/login" />;
  if (status === "needs-school") return <Redirect href="/select-school" />;
  // Authenticated as a different role — send them through the gate to be routed.
  if (role !== allow) return <Redirect href="/" />;

  return <>{children}</>;
}
