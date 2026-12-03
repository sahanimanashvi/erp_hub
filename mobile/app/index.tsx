/**
 * The role gate.
 *
 * Replaces the web portals' per-app route guard (each portal's (app)/layout.tsx
 * redirects to /login when status !== "authenticated"). Here one app serves
 * every supported role, so the scoped token's role also decides WHICH stack to
 * enter.
 */
import { Redirect } from "expo-router";
import { View } from "react-native";
import { useAuth } from "../src/auth/AuthProvider";
import { Spinner } from "../src/components/ui";

export default function Index() {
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

  switch (role) {
    case "student":
      return <Redirect href="/student/home" />;
    case "teacher":
      return <Redirect href="/teacher/home" />;
    case "parent":
      return <Redirect href="/parent/home" />;
    case "principal":
      return <Redirect href="/principal/home" />;
    default:
      // Authenticated, but the active membership has no mobile navigator.
      // login() rejects these accounts, so this is a defensive fallback only.
      return <Redirect href="/login" />;
  }
}
