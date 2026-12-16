import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { colors, layout, light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const BACK = layout.minTouchTarget;

/**
 * The news screens' header: a round white back key with a chevron, and the screen's title in the app's
 * card heading beside it, on one centre line. Back goes back, or to `fallback` when there is nothing to
 * go back to.
 */
export function NewsScreenHeader({ title, fallback, onBack }: {
  readonly title: string;
  readonly fallback: '/home' | '/news';
  /** Replaces leaving the screen, for a screen with its own step to step back from first. */
  readonly onBack?: (() => void) | undefined;
}) {
  const router = useRouter();
  return (
    <View style={styles.header}>
      <PressableScale
        accessibilityLabel="Back"
        accessibilityRole="button"
        onPress={() => {
          if (onBack) onBack();
          else if (router.canGoBack()) router.back();
          else router.replace(fallback);
        }}
        pressedScale={0.92}
        style={styles.back}
      >
        <Ionicons color={colors.textPrimary} name="chevron-back" size={dp(22)} />
      </PressableScale>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: BACK, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // A flat white disc on the grey page, a full touch target, the chevron in the primary ink (16.9:1).
  back: {
    width: BACK,
    height: BACK,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BACK / 2,
    backgroundColor: light.sheet,
  },
  // The app's section heading (Poppins Bold), 16.9:1 on the page.
  title: { ...typography.cardHeading, flexShrink: 1, color: light.text },
});
