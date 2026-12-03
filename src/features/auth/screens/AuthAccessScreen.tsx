import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from 'react-native-reanimated';

import { PerpalMascotMotion } from '@/components/brand/PerpalMascotMotion';
import { SuccessView } from '@/components/feedback/SuccessView';
import { AppScreen } from '@/components/layout/AppScreen';
import { PresenceView } from '@/components/motion/PresenceView';
import { Card } from '@/components/ui/Card';
import { AuthFlowCard } from '@/features/auth/components/AuthFlowCard';
import { useAuthHandoff } from '@/navigation/authHandoff';
import { useLaunchMotion } from '@/navigation/LaunchTransition';
import { colors, layout, motion, spacing, typography } from '@/theme/tokens';

const SUCCESS_SHEET_TRAVEL = 48;

export function AuthAccessScreen() {
  const { isAwaitingEntry, confirmEntry } = useAuthHandoff();
  const { progress, phase, mascot, onSignInLayout } = useLaunchMotion();
  const { heroTop, offsetX, offsetY, waveHeight, waveWidth } = mascot;

  const waveStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: -offsetX * (1 - progress.value) },
      { translateY: offsetY * (1 - progress.value) },
    ],
  }));
  const contentStyle = useAnimatedStyle(() => {
    const reveal = interpolate(progress.value, [0.62, 1], [0, 1], Extrapolation.CLAMP);
    return {
      opacity: reveal,
      transform: [{ translateY: (1 - reveal) * spacing.xs }],
    };
  });

  return (
    <AppScreen background={<View style={styles.surface} />}>
      <StatusBar style={isAwaitingEntry ? 'light' : 'dark'} />
      <View style={styles.content}>
        <View onLayout={onSignInLayout} style={[styles.hero, { paddingTop: heroTop }]}>
          <Animated.View style={waveStyle}>
            <PerpalMascotMotion
              height={waveHeight}
              playing={phase === 'handoff' || phase === 'finished'}
              variant="wave"
              width={waveWidth}
            />
          </Animated.View>
          <Animated.View style={contentStyle}>
            <Text accessibilityRole="header" style={styles.wordmark}>Perpal</Text>
          </Animated.View>
        </View>

        {isAwaitingEntry ? null : (
          <Animated.View style={[styles.formArea, contentStyle]}>
            <AuthFlowCard />
          </Animated.View>
        )}

        <PresenceView
          duration={motion.fade.duration}
          style={styles.scrim}
          toOpacity={0.72}
          visible={isAwaitingEntry}
        />

        <PresenceView
          accessibilityViewIsModal
          offsetY={SUCCESS_SHEET_TRAVEL}
          style={styles.successSheet}
          visible={isAwaitingEntry}
        >
          <Card>
            <SuccessView
              actionLabel="Enter Perpal"
              message="You're logged in and ready to trade."
              onAction={confirmEntry}
              title="You’re in"
            />
          </Card>
        </PresenceView>
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  surface: {
    flex: 1,
    backgroundColor: colors.signInSurface,
  },
  content: {
    flexGrow: 1,
    alignSelf: 'center',
    width: '100%',
    maxWidth: layout.maxContentWidth,
  },
  hero: {
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
  },
  wordmark: {
    ...typography.wordmark,
    color: colors.onLight,
    textAlign: 'center',
  },
  formArea: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 440,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.xl,
    paddingBottom: spacing.lg,
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.scrim,
  },
  successSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
});
