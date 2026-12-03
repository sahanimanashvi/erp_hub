/**
 * Catches render-time crashes so a bad response shape shows a recoverable screen
 * rather than a white one. Class component because React has no hook equivalent.
 */
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Text, View } from "react-native";
import { Button } from "./ui";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // No crash reporter is wired up yet; the console is what a developer has.
    console.error("Unhandled render error:", error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <View className="flex-1 items-center justify-center gap-4 bg-white px-8">
        <Text className="text-lg font-semibold text-slate-900">Something went wrong</Text>
        <Text className="text-center text-sm text-slate-500">
          The app hit an unexpected error. Try again, and if it keeps happening please tell
          your school administrator.
        </Text>
        <Button label="Try again" onPress={() => this.setState({ error: null })} />
      </View>
    );
  }
}
