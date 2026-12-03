/**
 * Shared primitives, mirroring the vocabulary each web portal defines in
 * components/ui.tsx (Card, StatCard, Spinner, EmptyState, ErrorState, Badge).
 * Same names and roles so the two platforms stay legible to the same people.
 */
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { ApiClientError } from "@skolar/api";
import { brand, slate } from "../theme/tokens";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <View
      className={`rounded-2xl border border-slate-100 bg-white p-4 ${className}`}
      style={{
        shadowColor: "#1e1b4b",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 12,
        elevation: 3,
      }}
    >
      {children}
    </View>
  );
}

export function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <Card className="flex-1">
      <Text className="text-xs font-medium uppercase text-slate-500">{label}</Text>
      <Text className="mt-1 text-2xl font-bold text-slate-900">{value}</Text>
      {hint ? <Text className="mt-0.5 text-xs text-slate-400">{hint}</Text> : null}
    </Card>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <View className="flex-1 items-center justify-center gap-3 p-8">
      <ActivityIndicator size="large" color={brand[600]} />
      {label ? <Text className="text-sm text-slate-500">{label}</Text> : null}
    </View>
  );
}

export function EmptyState({ title, message }: { title: string; message?: string }) {
  return (
    <View className="items-center justify-center gap-2 p-8">
      <Text className="text-base font-semibold text-slate-700">{title}</Text>
      {message ? (
        <Text className="text-center text-sm text-slate-500">{message}</Text>
      ) : null}
    </View>
  );
}

/**
 * Turns a thrown error into something a person can act on. The backend's error
 * envelope carries a human-readable `message`, so prefer it over the generic
 * Error text — but never show a raw 500 body.
 */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  let message = "Something went wrong. Please try again.";

  if (error instanceof ApiClientError) {
    if (error.status >= 500) {
      message = "The server is having trouble. Please try again in a moment.";
    } else if (error.status === 403) {
      message = "You do not have access to this.";
    } else if (error.error?.message) {
      message = error.error.message;
    }
  } else if (error instanceof Error && error.message) {
    message = error.message;
  }

  return (
    <View className="items-center justify-center gap-3 p-8">
      <Text className="text-base font-semibold text-slate-700">Couldn&apos;t load this</Text>
      <Text className="text-center text-sm text-slate-500">{message}</Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          className="mt-2 rounded-xl bg-brand-600 px-5 py-2.5 active:opacity-80"
        >
          <Text className="font-semibold text-white">Try again</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type BadgeTone = "neutral" | "success" | "warning" | "danger";

const BADGE_TONES: Record<BadgeTone, { bg: string; fg: string }> = {
  neutral: { bg: slate[100], fg: slate[700] },
  success: { bg: "#d1fae5", fg: "#047857" },
  warning: { bg: "#fef3c7", fg: "#b45309" },
  danger: { bg: "#ffe4e6", fg: "#be123c" },
};

export function Badge({ label, tone = "neutral" }: { label: string; tone?: BadgeTone }) {
  const c = BADGE_TONES[tone];
  return (
    <View className="self-start rounded-full px-2.5 py-1" style={{ backgroundColor: c.bg }}>
      <Text className="text-xs font-semibold" style={{ color: c.fg }}>
        {label}
      </Text>
    </View>
  );
}

export function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View className="px-4 pb-3 pt-2">
      <Text className="text-2xl font-bold text-slate-900">{title}</Text>
      {subtitle ? <Text className="mt-0.5 text-sm text-slate-500">{subtitle}</Text> : null}
    </View>
  );
}

export function Button({
  label,
  onPress,
  disabled,
  variant = "primary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary";
}) {
  const primary = variant === "primary";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      className={`items-center rounded-xl px-5 py-3.5 active:opacity-80 ${
        primary ? "bg-brand-600" : "border border-slate-200 bg-white"
      } ${disabled ? "opacity-50" : ""}`}
    >
      <Text className={`font-semibold ${primary ? "text-white" : "text-slate-700"}`}>{label}</Text>
    </Pressable>
  );
}
