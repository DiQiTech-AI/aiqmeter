import { Link } from "expo-router";
import { Button, Text, XStack, YStack, useMedia } from "tamagui";
import { nearestRankPercentile } from "@aiqmeter/core";
import { useThemeMode } from "./_layout";

export default function HomeScreen() {
  const { themeName, toggleTheme } = useThemeMode();
  const media = useMedia();
  const smokeP95 = nearestRankPercentile([120, 160, 210], 0.95);
  const isWide = media.md || media.lg;

  return (
    <YStack
      flex={1}
      backgroundColor="background"
      padding={16}
      alignItems="center"
    >
      <YStack width="100%" maxWidth={1120} gap={16}>
        <YStack gap={8}>
          <Text fontSize={28} fontWeight="700" color="color">
            AIQMeter
          </Text>
          <Text fontSize={15} color="color" opacity={0.8}>
            Cross-platform LLM Speed &amp; AIQ Benchmark (M0 Skeleton)
          </Text>
        </YStack>

        <XStack
          flexDirection={isWide ? "row" : "column"}
          gap={16}
        >
          <YStack
            flex={1}
            padding={16}
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={8}
          >
            <Text fontSize={13} color="color" opacity={0.75}>
              Core Runtime Smoke Test
            </Text>
            <Text fontSize={20} fontWeight="600" color="color">
              Core smoke P95: {smokeP95 !== null ? `${smokeP95} ms` : "N/A"}
            </Text>
            <Text fontSize={12} color="color" opacity={0.7}>
              Active theme: {themeName}
            </Text>
          </YStack>

          <YStack
            flex={1}
            padding={16}
            borderRadius={12}
            borderWidth={1}
            borderColor="borderColor"
            backgroundColor="backgroundHover"
            gap={12}
            justifyContent="space-between"
          >
            <Text fontSize={13} color="color" opacity={0.75}>
              Quick Actions
            </Text>
            <XStack gap={12} flexWrap="wrap">
              <Button onPress={toggleTheme}>
                Switch to {themeName === "dark" ? "Light" : "Dark"} Theme
              </Button>
              <Link href="/reports" asChild>
                <Button>Open Reports</Button>
              </Link>
            </XStack>
          </YStack>
        </XStack>
      </YStack>
    </YStack>
  );
}
