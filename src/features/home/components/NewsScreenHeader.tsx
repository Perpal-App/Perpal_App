import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { interfaceType, layout, light, spacing } from '@/theme/tokens';

export function NewsScreenHeader({ title, fallback }: {
  readonly title: string;
  readonly fallback: '/home' | '/news';
}) {
  const router = useRouter();
  return (
    <View style={styles.header}>
      <PressableScale accessibilityRole="button" onPress={() => {
        if (router.canGoBack()) router.back();
        else router.replace(fallback);
      }} style={styles.back}>
        <Text style={styles.link}>Back</Text>
      </PressableScale>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md },
  back: { minWidth: layout.minTouchTarget, minHeight: layout.minTouchTarget, justifyContent: 'center' },
  link: { ...interfaceType.control, color: light.link },
  title: { ...interfaceType.title, flexShrink: 1, color: light.text },
});
