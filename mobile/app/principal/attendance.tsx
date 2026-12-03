/**
 * Attendance for the most recently marked register, students and staff side by
 * side. The date is whatever the school last marked — not necessarily today —
 * so it is always shown rather than implied.
 */
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import type { AttendanceSummary } from "@skolar/api";
import { useAttendanceLatestDate, useAttendanceSummary } from "../../src/queries/hooks";
import { Card, ErrorState, PageHeader, Spinner, StatCard } from "../../src/components/ui";

function Register({
  heading,
  date,
  summary,
  loading,
}: {
  heading: string;
  date: string | null | undefined;
  summary: AttendanceSummary | undefined;
  loading: boolean;
}) {
  return (
    <View className="mt-6 px-4">
      <Text className="mb-2 text-base font-semibold text-slate-900">{heading}</Text>

      {loading ? (
        <Card>
          <Text className="text-sm text-slate-500">Loading…</Text>
        </Card>
      ) : !date ? (
        <Card>
          <Text className="text-sm text-slate-600">
            No register has been marked yet.
          </Text>
        </Card>
      ) : (
        <>
          <Card>
            <Text className="text-xs uppercase text-slate-500">{date}</Text>
            <Text className="mt-1 text-4xl font-bold text-slate-900">
              {Math.round(summary?.present_pct ?? 0)}%
            </Text>
            <Text className="mt-0.5 text-sm text-slate-500">
              present of {summary?.total ?? 0} marked
            </Text>
          </Card>

          <View className="mt-3 flex-row gap-3">
            <StatCard label="Present" value={summary?.present ?? 0} />
            <StatCard label="Absent" value={summary?.absent ?? 0} />
            <StatCard label="Late" value={summary?.late ?? 0} />
          </View>
        </>
      )}
    </View>
  );
}

export default function PrincipalAttendance() {
  const qc = useQueryClient();

  const studentDate = useAttendanceLatestDate("student");
  const studentSummary = useAttendanceSummary(studentDate.data?.date, "student");
  const staffDate = useAttendanceLatestDate("staff");
  const staffSummary = useAttendanceSummary(staffDate.data?.date, "staff");

  if (studentDate.isLoading) return <Spinner label="Loading attendance…" />;
  if (studentDate.isError) {
    return <ErrorState error={studentDate.error} onRetry={() => studentDate.refetch()} />;
  }

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <ScrollView
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={studentSummary.isRefetching}
            onRefresh={() => qc.invalidateQueries({ queryKey: ["attendance"] })}
          />
        }
      >
        <PageHeader title="Attendance" subtitle="Most recently marked register" />

        <Register
          heading="Students"
          date={studentDate.data?.date}
          summary={studentSummary.data}
          loading={studentSummary.isLoading}
        />

        <Register
          heading="Staff"
          date={staffDate.data?.date}
          summary={staffSummary.data}
          loading={staffDate.isLoading || staffSummary.isLoading}
        />
      </ScrollView>
    </SafeAreaView>
  );
}
