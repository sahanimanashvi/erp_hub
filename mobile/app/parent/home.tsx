import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { useChild } from "../../src/auth/ChildProvider";
import {
  useAnnouncements,
  useHomework,
  useInvoicesForStudent,
  useUnreadCounts,
} from "../../src/queries/hooks";
import { Card, EmptyState, ErrorState, PageHeader, Spinner, StatCard } from "../../src/components/ui";

export default function ParentHome() {
  const qc = useQueryClient();
  const { activeChild, isLoading, error } = useChild();
  const homework = useHomework(activeChild?.section_id);
  const invoices = useInvoicesForStudent(activeChild?.id ?? null);
  const announcements = useAnnouncements();
  const unread = useUnreadCounts();

  if (isLoading) return <Spinner label="Loading…" />;
  if (error) return <ErrorState error={error} />;

  if (!activeChild) {
    return (
      <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
        <PageHeader title="Home" />
        <EmptyState
          title="No children linked"
          message="Ask your school office to link your children to this account."
        />
      </SafeAreaView>
    );
  }

  const name = [activeChild.first_name, activeChild.last_name].filter(Boolean).join(" ");
  const due = (invoices.data?.items ?? []).filter((i) => i.status !== "paid");
  // Invoice.amount is a string — parse before summing.
  const dueTotal = due.reduce((sum, i) => {
    const n = Number.parseFloat(i.amount);
    return sum + (Number.isFinite(n) ? n : 0);
  }, 0);

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <ScrollView
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={invoices.isRefetching}
            onRefresh={() => qc.invalidateQueries()}
          />
        }
      >
        <PageHeader title={name} subtitle={activeChild.admission_no ?? undefined} />

        <View className="flex-row gap-3 px-4">
          <StatCard
            label="Fees due"
            value={dueTotal > 0 ? `₹${dueTotal.toLocaleString("en-IN")}` : "—"}
            hint={`${due.length} invoice${due.length === 1 ? "" : "s"}`}
          />
          <StatCard label="Messages" value={unread.messages} hint="unread" />
        </View>

        <View className="mt-4 flex-row gap-3 px-4">
          <StatCard label="Homework" value={homework.data?.items.length ?? 0} hint="tasks set" />
          <StatCard label="Alerts" value={unread.notifications} hint="unread" />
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
