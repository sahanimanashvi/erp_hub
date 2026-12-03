/**
 * School overview. Mirrors the web principal dashboard's top half — the KPI
 * tiles and recent announcements — using the same analytics calls.
 */
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../src/auth/AuthProvider";
import {
  useAnalyticsOverview,
  useAnnouncements,
  useAttendanceLatestDate,
  useAttendanceSummary,
} from "../../src/queries/hooks";
import { Card, ErrorState, PageHeader, Spinner, StatCard } from "../../src/components/ui";

/** Money arrives as a Decimal string; show whole rupees with thousands separators. */
function money(amount: string | undefined) {
  const n = Number(amount ?? 0);
  return Number.isFinite(n) ? `₹${Math.round(n).toLocaleString("en-IN")}` : "—";
}

export default function PrincipalHome() {
  const { user, activeSchool } = useAuth();
  const qc = useQueryClient();

  const overview = useAnalyticsOverview();
  const latest = useAttendanceLatestDate();
  const attendance = useAttendanceSummary(latest.data?.date);
  const announcements = useAnnouncements();

  if (overview.isLoading) return <Spinner label="Loading school overview…" />;
  if (overview.isError) {
    return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />;
  }

  const o = overview.data;
  const fees = o?.fees;
  const att = attendance.data;
  const latest3 = announcements.data?.items.slice(0, 3) ?? [];

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <ScrollView
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={overview.isRefetching}
            onRefresh={() => qc.invalidateQueries()}
          />
        }
      >
        <PageHeader
          title={activeSchool?.school_name ?? "School overview"}
          subtitle={user?.full_name ?? undefined}
        />

        <View className="flex-row gap-3 px-4">
          <StatCard label="Students" value={o?.students ?? 0} hint="enrolled" />
          <StatCard label="Staff" value={o?.staff ?? 0} hint="on roll" />
        </View>

        <View className="mt-3 flex-row gap-3 px-4">
          <StatCard label="Classes" value={o?.classes ?? 0} />
          <StatCard
            label="Exam avg"
            value={`${Math.round(o?.exam_avg_pct ?? 0)}%`}
            hint="all exams"
          />
        </View>

        <View className="mt-6 px-4">
          <Text className="mb-2 text-base font-semibold text-slate-900">Attendance</Text>
          {latest.isLoading || attendance.isLoading ? (
            <Card>
              <Text className="text-sm text-slate-500">Loading…</Text>
            </Card>
          ) : !latest.data?.date ? (
            <Card>
              <Text className="text-sm text-slate-600">
                No attendance has been marked yet. Once teachers start marking the register, the
                daily summary appears here.
              </Text>
            </Card>
          ) : (
            <Card>
              <Text className="text-xs uppercase text-slate-500">{att?.date}</Text>
              <Text className="mt-1 text-3xl font-bold text-slate-900">
                {Math.round(att?.present_pct ?? 0)}%
              </Text>
              <Text className="mt-0.5 text-sm text-slate-500">
                {att?.present ?? 0} present · {att?.absent ?? 0} absent · {att?.late ?? 0} late
              </Text>
            </Card>
          )}
        </View>

        <View className="mt-6 px-4">
          <Text className="mb-2 text-base font-semibold text-slate-900">Fees</Text>
          <View className="flex-row gap-3">
            <StatCard label="Collected" value={money(fees?.total_collected)} />
            <StatCard label="Outstanding" value={money(fees?.outstanding)} />
          </View>
        </View>

        <View className="mt-6 px-4">
          <Text className="mb-2 text-base font-semibold text-slate-900">Announcements</Text>
          {announcements.isLoading ? (
            <Card>
              <Text className="text-sm text-slate-500">Loading…</Text>
            </Card>
          ) : latest3.length === 0 ? (
            <Card>
              <Text className="text-sm text-slate-500">Nothing new right now.</Text>
            </Card>
          ) : (
            <View className="gap-3">
              {latest3.map((a) => (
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
