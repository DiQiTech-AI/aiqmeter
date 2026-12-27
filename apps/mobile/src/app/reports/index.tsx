import { Link } from "expo-router";
import { Button, Text, YStack } from "tamagui";

export default function ReportsPlaceholderScreen() {
  return (
    <YStack
      flex={1}
      backgroundColor="background"
      padding={16}
      alignItems="center"
    >
      <YStack
        width="100%"
        maxWidth={1120}
        gap={16}
        padding={16}
        borderRadius={12}
        borderWidth={1}
        borderColor="borderColor"
        backgroundColor="backgroundHover"
      >
        <Text fontSize={24} fontWeight="700" color="color">
          Benchmark Reports
        </Text>
        <Text fontSize={15} color="color" opacity={0.8}>
          Placeholder route verifying Expo Router multi-page navigation.
        </Text>
        <Link href="/" asChild>
          <Button alignSelf="flex-start">Back to Home</Button>
        </Link>
      </YStack>
    </YStack>
  );
}
