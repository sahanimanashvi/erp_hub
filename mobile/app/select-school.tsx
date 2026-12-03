/**
 * School picker — shown when one account holds several active memberships
 * (e.g. a parent with children in two schools, or a teacher who is also a
 * parent). Choosing one mints the scoped token for that school AND role.
 */
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Redirect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../src/auth/AuthProvider";
import { Card, ErrorState, PageHeader, Spinner } from "../src/components/ui";

const ROLE_LABEL: Record<string, string> = {
  student: "Student",
  teacher: "Teacher",
  parent: "Parent",
  principal: "Principal",
};

export default function SelectSchool() {
  const { status, memberships, chooseSchool, logout } = useAuth();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  if (status === "loading") return <Spinner />;
  if (status === "unauthenticated") return <Redirect href="/login" />;
  if (status === "authenticated") return <Redirect href="/" />;

  async function pick(schoolId: string) {
    setBusyId(schoolId);
    setError(null);
    try {
      await chooseSchool(schoolId);
    } catch (e) {
      setError(e);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      <PageHeader title="Choose a school" subtitle="Your account has access to more than one" />

      <ScrollView contentContainerClassName="gap-3 px-4 pb-8">
        {error ? <ErrorState error={error} /> : null}

        {memberships.map((m) => {
          const busy = busyId === m.school_id;
          return (
            <Pressable
              key={`${m.school_id}-${m.role}`}
              onPress={() => pick(m.school_id)}
              disabled={busyId !== null}
              className={busy ? "opacity-60" : ""}
            >
              <Card>
                <Text className="text-base font-semibold text-slate-900">{m.school_name}</Text>
                <Text className="mt-0.5 text-sm text-slate-500">
                  {ROLE_LABEL[m.role] ?? m.role}
                  {busy ? " · Signing in…" : ""}
                </Text>
              </Card>
            </Pressable>
          );
        })}

        <Pressable onPress={logout} className="mt-4 items-center py-3">
          <Text className="text-sm font-medium text-slate-500">Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
