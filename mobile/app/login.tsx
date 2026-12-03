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
import { Redirect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { ApiClientError } from "@skolar/api";
import { useAuth } from "../src/auth/AuthProvider";
import { Spinner } from "../src/components/ui";
import { slate } from "../src/theme/tokens";

export default function Login() {
  const { status, login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === "loading") return <Spinner />;
  if (status === "authenticated") return <Redirect href="/" />;
  if (status === "needs-school") return <Redirect href="/select-school" />;

  async function onSubmit() {
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (e) {
      // Login is rate-limited to 5 attempts per 60s per IP, and a 429 there
      // reads as "wrong password" unless we say otherwise.
      if (e instanceof ApiClientError) {
        if (e.status === 429) {
          setError("Too many attempts. Wait a minute and try again.");
        } else if (e.status === 401) {
          setError("That email or password is not right.");
        } else {
          setError(e.error?.message ?? "Could not sign in.");
        }
      } else {
        setError(e instanceof Error ? e.message : "Could not sign in.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-white">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerClassName="flex-grow justify-center px-6 py-10"
          keyboardShouldPersistTaps="handled"
        >
          <View className="mb-10">
            <Text className="text-3xl font-bold text-slate-900">Skolar</Text>
            <Text className="mt-2 text-base text-slate-500">
              Sign in to your school account
            </Text>
          </View>

          <View className="gap-4">
            <View className="gap-1.5">
              <Text className="text-sm font-medium text-slate-700">Email</Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                editable={!busy}
                placeholder="you@school.edu"
                placeholderTextColor={slate[400]}
                className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-base text-slate-900"
              />
            </View>

            <View className="gap-1.5">
              <Text className="text-sm font-medium text-slate-700">Password</Text>
              <TextInput
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
                editable={!busy}
                onSubmitEditing={onSubmit}
                returnKeyType="go"
                placeholder="••••••••"
                placeholderTextColor={slate[400]}
                className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-base text-slate-900"
              />
            </View>

            {error ? (
              <View className="rounded-xl bg-rose-50 px-4 py-3">
                <Text className="text-sm text-rose-700">{error}</Text>
              </View>
            ) : null}

            <Pressable
              onPress={onSubmit}
              disabled={busy}
              className={`mt-2 items-center rounded-xl bg-brand-600 px-5 py-4 active:opacity-80 ${
                busy ? "opacity-60" : ""
              }`}
            >
              <Text className="text-base font-semibold text-white">
                {busy ? "Signing in…" : "Sign in"}
              </Text>
            </Pressable>

            {/*
              There is no self-service password reset in the platform — the only
              path is a superadmin running /api/tenancy/schools/admins/reset-password.
              Saying so beats a link that goes nowhere.
            */}
            <Text className="mt-2 text-center text-xs text-slate-400">
              Forgot your password? Ask your school administrator to reset it.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
