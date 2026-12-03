import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../src/auth/AuthProvider";
import { endpoints } from "../../src/api/endpoints";
import { keys, useConversationMessages, useConversations } from "../../src/queries/hooks";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "../../src/components/ui";
import { slate } from "../../src/theme/tokens";

export default function ParentMessages() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const conversations = useConversations();
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  // Note: this hook calls OUR endpoints.conversationMessages, which sends
  // limit=100. The upstream @skolar/api method hardcodes limit=200 against a
  // paginator capped at 100 and therefore 422s on every call.
  const thread = useConversationMessages(openId);

  const send = useMutation({
    mutationFn: (body: string) => endpoints.sendMessage(openId as string, body),
    onSuccess: () => {
      setDraft("");
      if (openId) void qc.invalidateQueries({ queryKey: keys.messages(openId) });
      void qc.invalidateQueries({ queryKey: keys.unreadMessages });
    },
  });

  if (conversations.isLoading) return <Spinner label="Loading messages…" />;
  if (conversations.isError) {
    return <ErrorState error={conversations.error} onRetry={() => conversations.refetch()} />;
  }

  const list = conversations.data?.items ?? [];

  // --- Thread view -------------------------------------------------------
  if (openId) {
    return (
      <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
        <View className="flex-row items-center gap-3 px-4 py-3">
          <Pressable onPress={() => setOpenId(null)} hitSlop={8}>
            <Text className="text-base text-brand-600">← Back</Text>
          </Pressable>
          <Text className="text-base font-semibold text-slate-900">Conversation</Text>
        </View>

        <KeyboardAvoidingView
          className="flex-1"
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          keyboardVerticalOffset={80}
        >
          <ScrollView contentContainerClassName="gap-2 px-4 pb-4">
            {thread.isLoading ? (
              <Spinner />
            ) : thread.isError ? (
              <ErrorState error={thread.error} onRetry={() => thread.refetch()} />
            ) : (thread.data?.items.length ?? 0) === 0 ? (
              <EmptyState title="No messages yet" message="Send the first one below." />
            ) : (
              thread.data?.items.map((m) => {
                const mine = m.sender_id === user?.id;
                return (
                  <View
                    key={m.id}
                    className={`max-w-[80%] rounded-2xl px-4 py-2.5 ${
                      mine ? "self-end bg-brand-600" : "self-start bg-white"
                    }`}
                  >
                    <Text className={mine ? "text-white" : "text-slate-900"}>{m.body}</Text>
                  </View>
                );
              })
            )}
          </ScrollView>

          <View className="flex-row items-center gap-2 border-t border-slate-200 bg-white px-4 py-3">
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Write a message…"
              placeholderTextColor={slate[400]}
              multiline
              className="max-h-24 flex-1 rounded-xl bg-slate-100 px-4 py-2.5 text-base text-slate-900"
            />
            <Pressable
              onPress={() => draft.trim() && send.mutate(draft.trim())}
              disabled={!draft.trim() || send.isPending}
              className={`rounded-xl bg-brand-600 px-4 py-3 ${
                !draft.trim() || send.isPending ? "opacity-50" : "active:opacity-80"
              }`}
            >
              <Text className="font-semibold text-white">Send</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // --- Conversation list -------------------------------------------------
  return (
    <SafeAreaView className="flex-1 bg-slate-50" edges={["top"]}>
      <PageHeader title="Messages" />
      <ScrollView contentContainerClassName="gap-3 px-4 pb-8">
        {list.length === 0 ? (
          <EmptyState
            title="No conversations"
            message="Messages from teachers and the school office appear here."
          />
        ) : (
          list.map((c) => (
            <Pressable
              key={c.id}
              onPress={() => {
                setOpenId(c.id);
                // Fire-and-forget: a failed read receipt should not block opening.
                void endpoints.markConversationRead(c.id).then(
                  () => qc.invalidateQueries({ queryKey: keys.unreadMessages }),
                  () => undefined,
                );
              }}
            >
              <Card>
                {/*
                  CommConversation exposes participant user IDs only — no display
                  names, and there is no batch user-lookup endpoint. Showing the
                  timestamp is honest; a fabricated name would not be.
                */}
                <Text className="font-semibold text-slate-900">Conversation</Text>
                <Text className="mt-0.5 text-xs text-slate-500">
                  {c.last_message_at
                    ? `Last message ${new Date(c.last_message_at).toLocaleDateString()}`
                    : "No messages yet"}
                </Text>
              </Card>
            </Pressable>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
