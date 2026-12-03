/**
 * The principal stack is an oversight dashboard, not the full ERP. Every screen
 * here is read-only: the web portal keeps the setup tree, CRUD and the report
 * builder, which do not belong on a phone.
 */
import { Tabs } from "expo-router";
import { Text } from "react-native";
import { RoleGuard } from "../../src/components/RoleGuard";
import { brand, slate } from "../../src/theme/tokens";

function Icon({ glyph, color }: { glyph: string; color: string }) {
  return <Text style={{ fontSize: 20, color }}>{glyph}</Text>;
}

export default function PrincipalLayout() {
  return (
    <RoleGuard allow="principal">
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
          name="attendance"
          options={{
            title: "Attendance",
            tabBarIcon: ({ color }) => <Icon glyph="✅" color={color} />,
          }}
        />
        <Tabs.Screen
          name="people"
          options={{ title: "People", tabBarIcon: ({ color }) => <Icon glyph="👥" color={color} /> }}
        />
        <Tabs.Screen
          name="fees"
          options={{ title: "Fees", tabBarIcon: ({ color }) => <Icon glyph="💳" color={color} /> }}
        />
        <Tabs.Screen
          name="more"
          options={{ title: "More", tabBarIcon: ({ color }) => <Icon glyph="⋯" color={color} /> }}
        />
      </Tabs>
    </RoleGuard>
  );
}
