import { useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import { ApiClientError, type Invoice } from "@skolar/api";
import { useChild } from "../../src/auth/ChildProvider";
import { useInvoicesForStudent } from "../../src/queries/hooks";
import { payInvoice } from "../../src/payments/checkout";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
} from "../../src/components/ui";

function money(amount: string): string {
  const n = Number.parseFloat(amount); // API sends decimals as strings
  return Number.isFinite(n) ? `₹${n.toLocaleString("en-IN")}` : amount;
}

function statusTone(status: string): "success" | "warning" | "danger" | "neutral" {
  if (status === "paid") return "success";
  if (status === "overdue") return "danger";
  if (status === "partial") return "warning";
  return "neutral";
}

export default function ParentFees() {
  const qc = useQueryClient();
  const { activeChild, isLoading: childLoading } = useChild();
  const invoices = useInvoicesForStudent(activeChild?.id ?? null);
  const [payingId, setPayingId] = useState<string | null>(null);

  if (childLoading) return <Spinner />;

  if (!activeChild) {
    return (
      <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
        <PageHeader title="Fees" />
        <EmptyState title="No children linked" />
      </SafeAreaView>
    );
  }

  if (invoices.isLoading) return <Spinner label="Loading fees…" />;
  if (invoices.isError) {
    return <ErrorState error={invoices.error} onRetry={() => invoices.refetch()} />;
  }

  async function onPay(invoice: Invoice) {
    setPayingId(invoice.id);
    try {
      const result = await payInvoice(invoice.id);
      if (result.status === "paid") {
        await qc.invalidateQueries();
        Alert.alert("Payment recorded", `${invoice.title} is now marked paid.`);
      } else {
        Alert.alert("Not available", result.message);
      }
    } catch (e) {
      const message =
        e instanceof ApiClientError
          ? (e.error?.message ?? "The payment could not be completed.")
          : "The payment could not be completed.";
      Alert.alert("Payment failed", message);
    } finally {
      setPayingId(null);
    }
  }

  const items = invoices.data?.items ?? [];
  const outstanding = items.filter((i) => i.status !== "paid");

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader
        title="Fees"
        subtitle={`${[activeChild.first_name, activeChild.last_name].filter(Boolean).join(" ")} · ${
          outstanding.length
        } outstanding`}
      />
      <ScrollView
        contentContainerClassName="gap-3 px-4 pb-8"
        refreshControl={
          <RefreshControl refreshing={invoices.isRefetching} onRefresh={() => invoices.refetch()} />
        }
      >
        {items.length === 0 ? (
          <EmptyState title="No invoices" message="Nothing has been billed yet." />
        ) : (
          items.map((inv) => {
            const paid = inv.status === "paid";
            return (
              <Card key={inv.id}>
                <View className="flex-row items-start justify-between gap-3">
                  <View className="flex-1">
                    <Text className="font-semibold text-slate-900">{inv.title}</Text>
                    {inv.due_date ? (
                      <Text className="mt-0.5 text-xs text-slate-500">Due {inv.due_date}</Text>
                    ) : null}
                  </View>
                  <Badge label={inv.status} tone={statusTone(inv.status)} />
                </View>

                <View className="mt-3 flex-row items-baseline gap-2">
                  <Text className="text-xl font-bold text-slate-900">{money(inv.amount)}</Text>
                  {Number.parseFloat(inv.amount_paid) > 0 && !paid ? (
                    <Text className="text-xs text-slate-500">
                      {money(inv.amount_paid)} paid
                    </Text>
                  ) : null}
                </View>

                {!paid ? (
                  <View className="mt-3">
                    <Button
                      label={payingId === inv.id ? "Processing…" : "Pay now"}
                      onPress={() => void onPay(inv)}
                      disabled={payingId !== null}
                    />
                  </View>
                ) : null}
              </Card>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
