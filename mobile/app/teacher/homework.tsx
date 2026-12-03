import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHomework } from "../../src/queries/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";

export default function TeacherHomework() {
  // No section filter: a teacher sees every task in their school context, which
  // RLS already scopes for them.
  const homework = useHomework();

  if (homework.isLoading) return <Spinner label="Loading homework…" />;
  if (homework.isError) {
    return <ErrorState error={homework.error} onRetry={() => homework.refetch()} />;
  }

  const tasks = homework.data?.items ?? [];

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader title="Homework" subtitle={`${tasks.length} task${tasks.length === 1 ? "" : "s"}`} />
      <ScrollView
        contentContainerClassName="gap-3 px-4 pb-8"
        refreshControl={
          <RefreshControl refreshing={homework.isRefetching} onRefresh={() => homework.refetch()} />
        }
      >
        {tasks.length === 0 ? (
          <EmptyState title="No homework set" message="Tasks you assign will appear here." />
        ) : (
          tasks.map((t) => {
            const done = t.total_students > 0 ? t.submissions_count / t.total_students : 0;
            return (
              <Card key={t.id}>
                <View className="flex-row items-start justify-between gap-3">
                  <Text className="flex-1 font-semibold text-slate-900">{t.title}</Text>
                  <Badge
                    label={t.status.replace(/_/g, " ")}
                    tone={t.status === "active" ? "success" : "neutral"}
                  />
                </View>

                <Text className="mt-1 text-xs capitalize text-slate-500">
                  {t.task_type.replace(/_/g, " ")}
                  {t.due_date ? ` · due ${t.due_date}` : ""}
                </Text>

                {/* Submission progress is the number a teacher actually acts on. */}
                <View className="mt-3">
                  <View className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <View
                      className="h-full rounded-full bg-brand-600"
                      style={{ width: `${Math.round(done * 100)}%` }}
                    />
                  </View>
                  <Text className="mt-1.5 text-xs text-slate-500">
                    {t.submissions_count}/{t.total_students} submitted
                    {t.late_count > 0 ? ` · ${t.late_count} late` : ""}
                    {t.reviewed_count > 0 ? ` · ${t.reviewed_count} reviewed` : ""}
                  </Text>
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
