import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { Loader } from '@/components/feedback/Loader';
import { PressableScale } from '@/components/ui/PressableScale';
import { light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

// Transform-only press feedback keeps text actions from reflowing their row.
const TEXT_ACTION_PRESSED_SCALE = 0.92;

const PRIVY_BRAND_URL =
  'https://privy.io/?utm_source=module&utm_medium=module&utm_campaign=registration_module';

type AuthTextActionProps = {
  disabled: boolean;
  label: string;
  loading?: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
};

/** Static text action; intentionally has no press or entrance animation. */
export function AuthTextAction({
  disabled,
  label,
  loading = false,
  onPress,
  style,
}: AuthTextActionProps) {
  const unavailable = disabled || loading;

  return (
    <PressableScale
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ busy: loading, disabled: unavailable }}
      disabled={unavailable}
      onPress={onPress}
      pressedScale={TEXT_ACTION_PRESSED_SCALE}
      style={[styles.textAction, style]}
    >
      {loading ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Loader color={light.link} />
        </View>
      ) : (
        <Text
          style={[
            styles.textActionLabel,
            unavailable && styles.disabledText,
          ]}
        >
          {label}
        </Text>
      )}
    </PressableScale>
  );
}

/** Privy's compact attribution footer, retained in every inline auth state. */
export function PrivyFooter() {
  return (
    <Pressable
      accessibilityLabel="Protected by Privy"
      accessibilityRole="link"
      onPress={() => void Linking.openURL(PRIVY_BRAND_URL)}
      style={styles.footer}
    >
      <Text style={styles.footerText}>Protected by</Text>
      <View style={styles.privyMark}>
        <View style={styles.privyDot} />
        <View style={styles.privyBase} />
      </View>
      <Text style={styles.privyText}>privy</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  textAction: {
    minHeight: dp(34),
    // Reserve width so swapping the label for the spinner never resizes the
    // action or shifts the row it sits in.
    minWidth: dp(64),
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  textActionLabel: {
    ...typography.button,
    color: light.link,
  },
  disabledText: {
    color: light.textPlaceholder,
  },
  footer: {
    minHeight: dp(24),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xxs,
  },
  footerText: {
    ...typography.caption,
    color: light.textSecondary,
  },
  privyMark: {
    width: dp(14),
    height: dp(16),
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  privyDot: {
    position: 'absolute',
    top: 0,
    width: dp(11),
    height: dp(11),
    borderRadius: dp(6),
    backgroundColor: light.textSecondary,
  },
  privyBase: {
    width: dp(14),
    height: dp(3),
    borderRadius: dp(2),
    backgroundColor: light.textSecondary,
  },
  privyText: {
    ...typography.action,
    color: light.textSecondary,
  },
});
