import { Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useChild } from "../../src/auth/ChildProvider";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";

export default function ParentChildren() {
  const { children, activeChild, setActiveChild, isLoading, error } = useChild();

  if (isLoading) return <Spinner label="Loading children…" />;
  if (error) return <ErrorState error={error} />;

  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader
        title="My children"
        subtitle={children.length > 1 ? "Tap to switch who you are viewing" : undefined}
      />
      <ScrollView contentContainerClassName="gap-3 px-4 pb-8">
        {children.length === 0 ? (
          <EmptyState
            title="No children linked"
            message="Ask your school office to link your children to this account."
          />
        ) : (
          children.map((c) => {
            const active = c.id === activeChild?.id;
            const name = [c.first_name, c.last_name].filter(Boolean).join(" ");
            return (
              <Pressable key={c.id} onPress={() => setActiveChild(c.id)}>
                <Card className={active ? "border-brand-600" : ""}>
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="flex-1">
                      <Text className="text-base font-semibold text-slate-900">{name}</Text>
                      <Text className="mt-0.5 text-sm text-slate-500">
                        {c.admission_no ?? "—"}
                        {c.roll_no ? ` · Roll ${c.roll_no}` : ""}
                      </Text>
                    </View>
                    {active ? <Badge label="Viewing" tone="success" /> : null}
                  </View>
                  {!c.section_id ? (
                    <Text className="mt-2 text-xs text-slate-400">
                      Not assigned to a class section yet
                    </Text>
                  ) : null}
                </Card>
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
