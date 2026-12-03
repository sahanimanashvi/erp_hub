import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHomework, useMyStudentRecord } from "../../src/queries/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";

/** Due today or overdue is what a student actually needs to see first. */
function dueTone(due: string | null | undefined): "danger" | "warning" | "neutral" {
  if (!due) return "neutral";
  const days = Math.ceil((new Date(due).getTime() - Date.now()) / 86_400_000);
  if (Number.isNaN(days)) return "neutral";
  if (days < 0) return "danger";
  if (days <= 1) return "warning";
  return "neutral";
}

function dueLabel(due: string | null | undefined): string {
  if (!due) return "No due date";
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return "No due date";
  const days = Math.ceil((d.getTime() - Date.now()) / 86_400_000);
  if (days < 0) return `Overdue by ${Math.abs(days)}d`;
  if (days === 0) return "Due today";
  if (days === 1) return "Due tomorrow";
  return `Due in ${days}d`;
}

export default function StudentHomework() {
  const student = useMyStudentRecord();
  const homework = useHomework(student.data?.section_id);

  if (student.isLoading || homework.isLoading) return <Spinner label="Loading homework…" />;

  if (!student.data?.section_id) {
    return (
      <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
        <PageHeader title="Homework" />
        <EmptyState
          title="No class section yet"
          message="Homework appears once the school assigns you to a section."
        />
      </SafeAreaView>
    );
  }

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
          <EmptyState title="Nothing due" message="No homework has been set for your class." />
        ) : (
          tasks.map((t) => (
            <Card key={t.id}>
              <View className="flex-row items-start justify-between gap-3">
                <Text className="flex-1 font-semibold text-slate-900">{t.title}</Text>
                <Badge label={dueLabel(t.due_date)} tone={dueTone(t.due_date)} />
              </View>
              {/*
                HomeworkTask carries no body/description field — only counts and
                status. So the secondary line shows the task type and where it
                stands, which is what the data actually supports.
              */}
              <Text className="mt-2 text-sm capitalize text-slate-600">
                {t.task_type.replace(/_/g, " ")} · {t.status.replace(/_/g, " ")}
              </Text>
            </Card>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
