/**
 * Fee collection at a glance plus the recent invoice ledger.
 *
 * Read-only by design: issuing invoices and recording payments stay on the web
 * portal, where the fee structure and payment gateway settings live.
 */
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { useAnalyticsOverview, useInvoicesAll } from "../../src/queries/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner, StatCard } from "../../src/components/ui";

function money(amount: string | undefined) {
  const n = Number(amount ?? 0);
  return Number.isFinite(n) ? `₹${Math.round(n).toLocaleString("en-IN")}` : "—";
}

/** Invoice status is a free-form string server-side, so match loosely. */
function statusTone(status: string) {
  const s = status.toLowerCase();
  if (s === "paid") return "success" as const;
  if (s === "cancelled" || s === "void") return "neutral" as const;
  if (s === "overdue") return "danger" as const;
  return "warning" as const;
}

export default function PrincipalFees() {
  const qc = useQueryClient();
  const overview = useAnalyticsOverview();
  const invoices = useInvoicesAll();

  if (invoices.isLoading) return <Spinner label="Loading fees…" />;
  if (invoices.isError) {
    return <ErrorState error={invoices.error} onRetry={() => invoices.refetch()} />;
  }

  const fees = overview.data?.fees;
  const items = invoices.data?.items ?? [];

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <ScrollView
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            refreshing={invoices.isRefetching}
            onRefresh={() => {
              void qc.invalidateQueries({ queryKey: ["invoices"] });
              void qc.invalidateQueries({ queryKey: ["analytics"] });
            }}
          />
        }
      >
        <PageHeader title="Fees" subtitle="School-wide collection" />

        <View className="flex-row gap-3 px-4">
          <StatCard label="Collected" value={money(fees?.total_collected)} />
          <StatCard label="Outstanding" value={money(fees?.outstanding)} />
        </View>

        <View className="mt-3 flex-row gap-3 px-4">
          <StatCard label="Billed" value={money(fees?.total_billed)} />
          <StatCard
            label="Pending"
            value={fees?.pending_count ?? 0}
            hint={`${fees?.paid_count ?? 0} paid`}
          />
        </View>

        <View className="mt-6 px-4">
          <Text className="mb-2 text-base font-semibold text-slate-900">Recent invoices</Text>

          {items.length === 0 ? (
            <EmptyState
              title="No invoices yet"
              message="Invoices issued from the web portal will appear here."
            />
          ) : (
            <View className="gap-3">
              {items.map((inv) => (
                <Card key={inv.id}>
                  <View className="flex-row items-start justify-between gap-3">
                    <Text className="flex-1 font-semibold text-slate-900">{inv.title}</Text>
                    <Badge label={inv.status} tone={statusTone(inv.status)} />
                  </View>
                  <Text className="mt-1 text-sm text-slate-500">
                    {inv.student_name ?? "—"}
                  </Text>
                  <Text className="mt-1 text-sm text-slate-600">
                    {money(inv.amount_paid)} of {money(inv.amount)}
                    {inv.due_date ? ` · due ${inv.due_date}` : ""}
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
