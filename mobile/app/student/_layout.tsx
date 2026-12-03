import { Tabs } from "expo-router";
import { Text } from "react-native";
import { RoleGuard } from "../../src/components/RoleGuard";
import { brand, slate } from "../../src/theme/tokens";

/**
 * Icons are emoji for now — lucide-react is DOM-only and cannot be imported
 * here. Swapping in lucide-react-native later touches only this line.
 */
function Icon({ glyph, color }: { glyph: string; color: string }) {
  return <Text style={{ fontSize: 20, color }}>{glyph}</Text>;
}

export default function StudentLayout() {
  return (
    <RoleGuard allow="student">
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
          options={{
            title: "Home",
            tabBarIcon: ({ color }) => <Icon glyph="🏠" color={color} />,
          }}
        />
        <Tabs.Screen
          name="timetable"
          options={{
            title: "Timetable",
            tabBarIcon: ({ color }) => <Icon glyph="🗓" color={color} />,
          }}
        />
        <Tabs.Screen
          name="homework"
          options={{
            title: "Homework",
            tabBarIcon: ({ color }) => <Icon glyph="📚" color={color} />,
          }}
        />
        <Tabs.Screen
          name="grades"
          options={{
            title: "Grades",
            tabBarIcon: ({ color }) => <Icon glyph="📊" color={color} />,
          }}
        />
        <Tabs.Screen
          name="more"
          options={{
            title: "More",
            tabBarIcon: ({ color }) => <Icon glyph="⋯" color={color} />,
          }}
        />
      </Tabs>
    </RoleGuard>
  );
}
