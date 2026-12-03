import { useMemo } from "react";
import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { TimetableSlot } from "@skolar/api";
import { useMyStudentRecord, useSubjects, useTimetable } from "../../src/queries/hooks";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function StudentTimetable() {
  const student = useMyStudentRecord();
  const timetable = useTimetable(student.data?.section_id);
  const subjects = useSubjects();

  /**
   * TimetableSlot carries subject_id only — names live on a separate endpoint,
   * so the join happens here rather than server-side.
   */
  const subjectName = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of subjects.data?.items ?? []) map.set(s.id, s.name);
    return map;
  }, [subjects.data]);

  const byDay = useMemo(() => {
    const groups = new Map<number, TimetableSlot[]>();
    for (const slot of timetable.data?.items ?? []) {
      const list = groups.get(slot.day_of_week) ?? [];
      list.push(slot);
      groups.set(slot.day_of_week, list);
    }
    for (const list of groups.values()) list.sort((a, b) => a.period_no - b.period_no);
    return [...groups.entries()].sort(([a], [b]) => a - b);
  }, [timetable.data]);

  if (student.isLoading || timetable.isLoading) return <Spinner label="Loading timetable…" />;

  if (!student.data?.section_id) {
    return (
      <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
        <PageHeader title="Timetable" />
        <EmptyState
          title="No class section yet"
          message="Your timetable appears once the school assigns you to a section."
        />
      </SafeAreaView>
    );
  }

  if (timetable.isError) {
    return <ErrorState error={timetable.error} onRetry={() => timetable.refetch()} />;
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader title="Timetable" />
      <ScrollView contentContainerClassName="gap-4 px-4 pb-8">
        {byDay.length === 0 ? (
          <EmptyState title="No timetable published" message="Check back once the school sets it." />
        ) : (
          byDay.map(([day, slots]) => (
            <View key={day} className="gap-2">
              <Text className="text-sm font-semibold uppercase text-slate-500">
                {DAYS[day] ?? `Day ${day}`}
              </Text>
              {slots.map((slot) => (
                <Card key={slot.id}>
                  <View className="flex-row items-center justify-between">
                    <View className="flex-1 pr-3">
                      <Text className="font-semibold text-slate-900">
                        {slot.is_break
                          ? (slot.label ?? "Break")
                          : (subjectName.get(slot.subject_id ?? "") ?? "Class")}
                      </Text>
                      <Text className="mt-0.5 text-xs text-slate-500">
                        Period {slot.period_no}
                      </Text>
                    </View>
                    <Text className="text-sm text-slate-600">
                      {slot.start_time}–{slot.end_time}
                    </Text>
                  </View>
                </Card>
              ))}
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
