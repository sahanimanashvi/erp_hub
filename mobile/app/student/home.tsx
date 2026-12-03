import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../src/auth/AuthProvider";
import {
  useAnnouncements,
  useHomework,
  useMyStudentRecord,
  useUnreadCounts,
} from "../../src/queries/hooks";
import { Card, ErrorState, PageHeader, Spinner, StatCard } from "../../src/components/ui";

export default function StudentHome() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const student = useMyStudentRecord();
  const homework = useHomework(student.data?.section_id);
  const announcements = useAnnouncements();
  const unread = useUnreadCounts();

  if (student.isLoading) return <Spinner label="Loading your profile…" />;
  if (student.isError) {
    return <ErrorState error={student.error} onRetry={() => student.refetch()} />;
  }

  const rec = student.data;
  const firstName = rec?.first_name ?? user?.full_name?.split(" ")[0] ?? "there";
  const pending = homework.data?.items.length ?? 0;
  const latest = announcements.data?.items.slice(0, 3) ?? [];

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <ScrollView
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={student.isRefetching}
            onRefresh={() => qc.invalidateQueries()}
          />
        }
      >
        <PageHeader title={`Hi, ${firstName}`} subtitle={rec?.admission_no ?? undefined} />

        <View className="flex-row gap-3 px-4">
          <StatCard label="Homework" value={pending} hint={pending === 1 ? "task" : "tasks"} />
          <StatCard label="Messages" value={unread.messages} hint="unread" />
        </View>

        {!rec?.section_id ? (
          <View className="mx-4 mt-4">
            <Card>
              <Text className="text-sm text-slate-600">
                You are not assigned to a class section yet, so your timetable and homework
                will be empty. Your school office can set this up.
              </Text>
            </Card>
          </View>
        ) : null}

        <View className="mt-6 px-4">
          <Text className="mb-2 text-base font-semibold text-slate-900">Announcements</Text>
          {announcements.isLoading ? (
            <Card>
              <Text className="text-sm text-slate-500">Loading…</Text>
            </Card>
          ) : latest.length === 0 ? (
            <Card>
              <Text className="text-sm text-slate-500">Nothing new right now.</Text>
            </Card>
          ) : (
            <View className="gap-3">
              {latest.map((a) => (
                <Card key={a.id}>
                  <Text className="font-semibold text-slate-900">{a.title}</Text>
                  <Text numberOfLines={3} className="mt-1 text-sm text-slate-600">
                    {a.body}
                  </Text>
                </Card>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
