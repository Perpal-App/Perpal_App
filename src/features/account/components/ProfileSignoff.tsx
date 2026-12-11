import * as Haptics from 'expo-haptics';
import { useCallback, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { PerpalMascotMotion } from '@/components/brand/PerpalMascotMotion';
import { PerpalWordmark } from '@/components/brand/PerpalWordmark';
import { useScreenBottomInset } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { light, spacing, typography } from '@/theme/tokens';

const TAGLINE = 'Level up\nyour money.';
const CAT = 30;
const WORDMARK_WIDTH = 76;
/** Dot grid: one dot every `DOT_STEP` points, faded in row by row toward the bottom. */
const DOT_STEP = 12;
const DOT_RADIUS = 1.3;
const DOT_PEAK = 0.9;

/**
 * The end of Profile. The pattern Zepto, Swiggy, and Blinkit use at the bottom of a screen: a
 * large, quiet tagline and the brand signature under it, centred. The signature is the cat mark
 * beside the wordmark, the logo as one lockup; the cat blinks when tapped. It all sits on a
 * dot-grid texture that fades in toward the bottom edge.
 *
 * The texture runs the full width, grows to fill whatever height is left in the sheet, and runs
 * down under the tab bar and the home indicator to the screen's edge (the screen bleeds its bottom
 * inset), so the screen ends in texture with no gap. Its height is measured, never fixed. Each dot
 * row has its own opacity, a fade with no mask, which keeps it cheap and identical on both platforms.
 */
export function ProfileSignoff({ tabBarClearance }: { readonly tabBarClearance: number }) {
  const gutter = useContentGutter();
  const bottomInset = tabBarClearance + useScreenBottomInset();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [blinking, setBlinking] = useState(false);
  const blink = useCallback(() => {
    if (Platform.OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setBlinking(true);
  }, []);
  const stop = useCallback(() => setBlinking(false), []);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
  }, []);

  const rows = Math.ceil(size.height / DOT_STEP);

  return (
    <View onLayout={measure} style={[styles.root, { paddingBottom: bottomInset }]}>
      {size.width > 0 ? (
        <Svg
          accessibilityElementsHidden
          height={size.height}
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          width={size.width}
        >
          <Defs>
            <Pattern height={DOT_STEP} id="pc-signoff-dots" patternUnits="userSpaceOnUse" width={DOT_STEP}>
              <Circle cx={DOT_STEP / 2} cy={DOT_STEP / 2} fill={light.signoffDot} r={DOT_RADIUS} />
            </Pattern>
          </Defs>
          {Array.from({ length: rows }, (_, row) => {
            const t = rows <= 1 ? 1 : row / (rows - 1);
            return (
              <Rect
                key={row}
                fill="url(#pc-signoff-dots)"
                fillOpacity={DOT_PEAK * t * t}
                height={DOT_STEP}
                width={size.width}
                x={0}
                y={row * DOT_STEP}
              />
            );
          })}
        </Svg>
      ) : null}
      <View style={[styles.content, { paddingHorizontal: gutter }]}>
        <Text accessibilityLabel="Level up your money." style={styles.tagline}>{TAGLINE}</Text>
        <View style={styles.signature}>
          <Pressable
            accessibilityHint="Makes the Perpal cat blink"
            accessibilityLabel="Perpal cat"
            accessibilityRole="button"
            hitSlop={10}
            onPress={blink}
          >
            <PerpalMascotMotion height={CAT} onFinish={stop} playing={blinking} variant="blink" width={CAT} />
          </Pressable>
          <View accessibilityLabel="Perpal" accessible>
            <PerpalWordmark color={light.signoffBrand} width={WORDMARK_WIDTH} />
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Takes the sheet's remaining height, content at the top, so the texture fills to the bottom.
  root: {
    flexGrow: 1,
    alignSelf: 'stretch',
    paddingTop: spacing.xxl,
  },
  // Centred: the tagline, then the logo lockup under it.
  content: {
    alignItems: 'center',
    gap: spacing.md,
  },
  tagline: {
    ...typography.signoff,
    color: light.signoff,
    textAlign: 'center',
  },
  // Cat mark and wordmark as one lockup, centred on each other.
  signature: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
});
