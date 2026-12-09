import LottieView from 'lottie-react-native';
import type { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

// dotLottie brand success animation (registered as a Metro asset in
// metro.config.js). It is already in the brand purple, so no tint is applied.
// Expo's eslint asset-require allowlist covers images/fonts but not `.lottie`,
// so this one documented asset require is allowed explicitly.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- dotLottie asset load
const successAnimation = require('../../../assets/lotties/success-purple.lottie') as ComponentProps<
  typeof LottieView
>['source'];

/**
 * The dotLottie canvas is 600x600 with the badge sitting in the middle, so most
 * of it is transparent padding. Sizing the layout box up to enlarge the badge
 * therefore costs far more vertical space than it adds visible artwork — that is
 * what pushed the action button off screen.
 *
 * Instead the box stays compact and the view is scaled. A transform does not
 * affect layout, and visible size tracks `box * scale`, so keeping that product
 * at `132 * 3` renders the badge at 3x its original size for any amount of
 * padding, while the sheet stays short enough to keep the button in view.
 */
const ANIMATION_BOX = dp(170);
const ANIMATION_SCALE = (132 * 3) / ANIMATION_BOX;

type SuccessViewProps = {
  title?: string;
  message?: string;
  actionLabel?: string;
  onAction: () => void;
};

/**
 * Success confirmation for a light surface: the brand Lottie plays once above a bold title, one
 * line of secondary text, and the raised brand action. Sized to drop into a bottom sheet.
 *
 * Type follows the sign-in screen: the title in the Poppins welcome style, the message in the
 * shared body style in the secondary colour (5.93:1 on white), the action in bold capitals.
 *
 * Under reduce motion the animation is pinned to its final frame (the completed
 * check) rather than playing, so the state is still conveyed without movement.
 */
export function SuccessView({
  title = 'Success!',
  message,
  actionLabel = 'Continue',
  onAction,
}: SuccessViewProps) {
  const reduceMotion = useReducedMotion();

  return (
    <View style={styles.container}>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        <LottieView
          autoPlay={!reduceMotion}
          loop={false}
          source={successAnimation}
          style={styles.animation}
          // Pin to the last frame instead of animating when motion is reduced.
          {...(reduceMotion ? { progress: 1 } : null)}
        />
      </View>

      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>

      {message ? <Text style={styles.message}>{message}</Text> : null}

      <View style={styles.action}>
        <ChunkyButton label={actionLabel} onPress={onAction} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
  },
  animation: {
    width: ANIMATION_BOX,
    height: ANIMATION_BOX,
    transform: [{ scale: ANIMATION_SCALE }],
  },
  // A bundled face with no `fontWeight` from a system style: mixing the two made Android measure
  // one font and draw the other, which cut the last word off the title.
  title: {
    ...typography.welcome,
    marginTop: spacing.md,
    color: light.text,
    textAlign: 'center',
  },
  message: {
    ...typography.body,
    marginTop: spacing.xxs,
    color: light.textSecondary,
    textAlign: 'center',
  },
  action: {
    marginTop: spacing.xl,
    alignSelf: 'stretch',
  },
});
