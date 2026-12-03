/**
 * Student and staff directory in one screen, switched by a segmented control.
 *
 * Both lists are capped at MAX_PAGE_LIMIT by the endpoint, so search filters the
 * page already in hand rather than round-tripping. A school past that size needs
 * server-side search — the web portal's paginated table is the right tool there.
 */
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { TextInput } from "react-native";
import { useStaffList, useStudentsPage } from "../../src/queries/hooks";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";
import { slate } from "../../src/theme/tokens";

type Segment = "students" | "staff";

function fullName(first: string, last: string | null) {
  return last ? `${first} ${last}` : first;
}

function tone(status: string) {
  return status === "active" ? "success" : "neutral";
}

export default function PrincipalPeople() {
  const [segment, setSegment] = useState<Segment>("students");
  const [term, setTerm] = useState("");

  const students = useStudentsPage();
  const staff = useStaffList();

  const active = segment === "students" ? students : staff;
  const q = term.trim().toLowerCase();

  const studentRows = useMemo(() => {
    const items = students.data?.items ?? [];
    if (!q) return items;
    return items.filter(
      (s) =>
        fullName(s.first_name, s.last_name).toLowerCase().includes(q) ||
        s.admission_no.toLowerCase().includes(q),
    );
  }, [students.data, q]);

  const staffRows = useMemo(() => {
    const items = staff.data?.items ?? [];
    if (!q) return items;
    return items.filter(
      (s) =>
        fullName(s.first_name, s.last_name).toLowerCase().includes(q) ||
        s.employee_no.toLowerCase().includes(q) ||
        s.designation.toLowerCase().includes(q),
    );
  }, [staff.data, q]);

  if (active.isLoading) return <Spinner label="Loading directory…" />;
  if (active.isError) return <ErrorState error={active.error} onRetry={() => active.refetch()} />;

  const count = segment === "students" ? studentRows.length : staffRows.length;

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader title="People" subtitle={`${count} ${count === 1 ? "person" : "people"}`} />

      <View className="flex-row gap-2 px-4 pb-3">
        {(["students", "staff"] as const).map((s) => {
          const on = segment === s;
          return (
            <Pressable
              key={s}
              onPress={() => setSegment(s)}
              className={`flex-1 items-center rounded-xl px-4 py-2.5 ${
                on ? "bg-brand-600" : "border border-slate-200 bg-white"
              }`}
            >
              <Text className={`font-semibold ${on ? "text-white" : "text-slate-700"}`}>
                {s === "students" ? "Students" : "Staff"}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View className="px-4 pb-3">
        <TextInput
          value={term}
          onChangeText={setTerm}
          placeholder={segment === "students" ? "Search name or admission no." : "Search name or role"}
          placeholderTextColor={slate[400]}
          autoCapitalize="none"
          autoCorrect={false}
          className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-base text-slate-900"
        />
      </View>

      <ScrollView
        contentContainerClassName="gap-3 px-4 pb-8"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={active.isRefetching} onRefresh={() => active.refetch()} />
        }
      >
        {count === 0 ? (
          <EmptyState
            title={q ? "No matches" : "Nobody here yet"}
            message={
              q
                ? "Try a different name or number."
                : "People added in the web portal will appear here."
            }
          />
        ) : segment === "students" ? (
          studentRows.map((s) => (
            <Card key={s.id}>
              <View className="flex-row items-start justify-between gap-3">
                <Text className="flex-1 font-semibold text-slate-900">
                  {fullName(s.first_name, s.last_name)}
                </Text>
                <Badge label={s.status} tone={tone(s.status)} />
              </View>
              <Text className="mt-1 text-sm text-slate-500">
                {s.admission_no}
                {s.roll_no ? ` · Roll ${s.roll_no}` : ""}
              </Text>
            </Card>
          ))
        ) : (
          staffRows.map((s) => (
            <Card key={s.id}>
              <View className="flex-row items-start justify-between gap-3">
                <Text className="flex-1 font-semibold text-slate-900">
                  {fullName(s.first_name, s.last_name)}
                </Text>
                <Badge label={s.status} tone={tone(s.status)} />
              </View>
              <Text className="mt-1 text-sm text-slate-500">
                {s.designation} · {s.employee_no}
              </Text>
              {s.phone ? <Text className="mt-0.5 text-sm text-slate-400">{s.phone}</Text> : null}
            </Card>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
