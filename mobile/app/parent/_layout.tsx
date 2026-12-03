import { Tabs } from "expo-router";
import { Text } from "react-native";
import { RoleGuard } from "../../src/components/RoleGuard";
import { ChildProvider } from "../../src/auth/ChildProvider";
import { brand, slate } from "../../src/theme/tokens";

function Icon({ glyph, color }: { glyph: string; color: string }) {
  return <Text style={{ fontSize: 20, color }}>{glyph}</Text>;
}

export default function ParentLayout() {
  return (
    <RoleGuard allow="parent">
      <ChildProvider>
        <Tabs
          screenOptions={{
            headerShown: false,
            tabBarActiveTintColor: brand[600],
            tabBarInactiveTintColor: slate[400],
            tabBarStyle: { borderTopColor: slate[200] },
          }}
        >
          <Tabs.Screen
            name="home"
            options={{ title: "Home", tabBarIcon: ({ color }) => <Icon glyph="🏠" color={color} /> }}
          />
          <Tabs.Screen
            name="children"
            options={{
              title: "Children",
              tabBarIcon: ({ color }) => <Icon glyph="👨‍👩‍👧" color={color} />,
            }}
          />
          <Tabs.Screen
            name="fees"
            options={{ title: "Fees", tabBarIcon: ({ color }) => <Icon glyph="💳" color={color} /> }}
          />
          <Tabs.Screen
            name="messages"
            options={{
              title: "Messages",
              tabBarIcon: ({ color }) => <Icon glyph="💬" color={color} />,
            }}
          />
          <Tabs.Screen
            name="more"
            options={{ title: "More", tabBarIcon: ({ color }) => <Icon glyph="⋯" color={color} /> }}
          />
        </Tabs>
      </ChildProvider>
    </RoleGuard>
  );
}
