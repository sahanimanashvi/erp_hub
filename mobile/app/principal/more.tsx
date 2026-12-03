import { Alert, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../../src/auth/AuthProvider";
import { useAnnouncements, useMyStaffRecord } from "../../src/queries/hooks";
import { Button, Card, PageHeader } from "../../src/components/ui";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between py-2">
      <Text className="text-sm text-slate-500">{label}</Text>
      <Text className="text-sm font-medium text-slate-900">{value}</Text>
    </View>
  );
}

export default function PrincipalMore() {
  const { user, activeSchool, logout } = useAuth();
  // A principal is a membership, not necessarily an HR staff row — /staff/me
  // 404s for one provisioned straight into the school. The auth user covers the
  // profile either way, so this query is allowed to fail quietly.
  const staff = useMyStaffRecord();
  const announcements = useAnnouncements();

  const rec = staff.isSuccess ? staff.data : undefined;
  const fullName = rec ? [rec.first_name, rec.last_name].filter(Boolean).join(" ") : null;

  function confirmLogout() {
    Alert.alert("Sign out", "You will need to sign in again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void logout() },
    ]);
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader title="More" />
      <ScrollView contentContainerClassName="gap-4 px-4 pb-8">
        <Card>
          <Text className="mb-2 text-base font-semibold text-slate-900">
            {fullName ?? user?.full_name ?? "Profile"}
          </Text>
          <Row label="Email" value={rec?.email ?? user?.email ?? "—"} />
          <Row label="Role" value="Principal" />
          {rec?.employee_no ? <Row label="Employee no." value={rec.employee_no} /> : null}
          {activeSchool ? <Row label="School" value={activeSchool.school_name} /> : null}
        </Card>

        <Card>
          <Text className="text-sm text-slate-600">
            This app is a read-only overview. Admissions, fee collection, timetables and school
            setup are managed in the web portal.
          </Text>
        </Card>

        <View>
          <Text className="mb-2 text-base font-semibold text-slate-900">Announcements</Text>
          <View className="gap-3">
            {(announcements.data?.items ?? []).map((a) => (
              <Card key={a.id}>
                <Text className="font-semibold text-slate-900">{a.title}</Text>
                <Text className="mt-1 text-sm text-slate-600">{a.body}</Text>
              </Card>
            ))}
            {(announcements.data?.items.length ?? 0) === 0 ? (
              <Card>
                <Text className="text-sm text-slate-500">No announcements.</Text>
              </Card>
            ) : null}
          </View>
        </View>

        <Button label="Sign out" variant="secondary" onPress={confirmLogout} />
      </ScrollView>
    </SafeAreaView>
  );
}
