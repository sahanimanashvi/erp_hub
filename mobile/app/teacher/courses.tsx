import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useCourses, useMyStaffRecord } from "../../src/queries/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";

export default function TeacherCourses() {
  const staff = useMyStaffRecord();
  const courses = useCourses(staff.data?.id ? { teacher_id: staff.data.id } : {});

  if (staff.isLoading || courses.isLoading) return <Spinner label="Loading classes…" />;
  if (courses.isError) {
    return <ErrorState error={courses.error} onRetry={() => courses.refetch()} />;
  }

  const items = courses.data?.items ?? [];

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader
        title="My classes"
        subtitle={`${items.length} course${items.length === 1 ? "" : "s"}`}
      />
      <ScrollView
        contentContainerClassName="gap-3 px-4 pb-8"
        refreshControl={
          <RefreshControl refreshing={courses.isRefetching} onRefresh={() => courses.refetch()} />
        }
      >
        {items.length === 0 ? (
          <EmptyState
            title="No classes assigned"
            message="Courses you teach will appear here once the school assigns them."
          />
        ) : (
          items.map((c) => (
            <Card key={c.id}>
              <View className="flex-row items-start justify-between gap-3">
                <Text className="flex-1 font-semibold text-slate-900">{c.title}</Text>
                <Badge label={c.status} tone={c.status === "active" ? "success" : "neutral"} />
              </View>
              {c.description ? (
                <Text numberOfLines={3} className="mt-2 text-sm text-slate-600">
                  {c.description}
                </Text>
              ) : null}
            </Card>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
