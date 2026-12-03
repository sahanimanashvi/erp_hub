import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../src/auth/AuthProvider";
import {
  useAnnouncements,
  useCourses,
  useMyStaffRecord,
  useUnreadCounts,
} from "../../src/queries/hooks";
import { Card, ErrorState, PageHeader, Spinner, StatCard } from "../../src/components/ui";

export default function TeacherHome() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const staff = useMyStaffRecord();
  const courses = useCourses(staff.data?.id ? { teacher_id: staff.data.id } : {});
  const announcements = useAnnouncements();
  const unread = useUnreadCounts();

  if (staff.isLoading) return <Spinner label="Loading your profile…" />;
  if (staff.isError) return <ErrorState error={staff.error} onRetry={() => staff.refetch()} />;

  const rec = staff.data;
  const firstName = rec?.first_name ?? user?.full_name?.split(" ")[0] ?? "there";

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <ScrollView
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={staff.isRefetching}
            onRefresh={() => qc.invalidateQueries()}
          />
        }
      >
        <PageHeader title={`Hi, ${firstName}`} subtitle={rec?.designation ?? undefined} />

        <View className="flex-row gap-3 px-4">
          <StatCard label="Classes" value={courses.data?.items.length ?? 0} hint="assigned" />
          <StatCard label="Messages" value={unread.messages} hint="unread" />
        </View>

        <View className="mt-6 px-4">
          <Text className="mb-2 text-base font-semibold text-slate-900">Announcements</Text>
          <View className="gap-3">
            {(announcements.data?.items ?? []).slice(0, 3).map((a) => (
              <Card key={a.id}>
                <Text className="font-semibold text-slate-900">{a.title}</Text>
                <Text numberOfLines={3} className="mt-1 text-sm text-slate-600">
                  {a.body}
                </Text>
              </Card>
            ))}
            {(announcements.data?.items.length ?? 0) === 0 ? (
              <Card>
                <Text className="text-sm text-slate-500">Nothing new right now.</Text>
              </Card>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
