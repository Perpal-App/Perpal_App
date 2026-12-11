import * as Haptics from 'expo-haptics';
import type { TabTriggerSlotProps } from 'expo-router/ui';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { CHIP_HEIGHT, ICON_SIZE, type TabItem } from '@/navigation/tabs/tabBarGeometry';
import { FitText } from '@/components/ui/FitText';
import { layout, light, motion, spacing, typography } from '@/theme/tokens';
import { textCap } from '@/theme/density';

const { tabBar } = motion;
const CHIP_LAYOUT = LinearTransition.springify()
  .duration(tabBar.chip.duration)
  .dampingRatio(tabBar.chip.dampingRatio);
const LABEL_IN = FadeIn.duration(tabBar.label.inMs).delay(tabBar.label.inDelayMs);
const LABEL_OUT = FadeOut.duration(tabBar.label.outMs);
const PRESSED_SCALE = 0.9;
/** Each tab's 3D object (perpal-icons): always in colour, as in gamified tab bars; the chip marks selection. */
const TAB_ICONS: Record<TabItem['icon'], Icon3DName> = {
  home: 'home',
  trade: 'trend',
  portfolio: 'pie',
  account: 'person',
};

/**
 * One tab. The selected tab grows into a violet chip with its icon and name; the others are icons
 * only. Every slot is exactly as wide as its content and the bar spaces them evenly, so the gaps
 * between tabs are equal whichever one is selected. The slot and the chip both carry the same
 * layout spring, so neighbours glide aside as the chip opens instead of jumping; the label fades in
 * just after.
 */
export function TabBarButton({
  isFocused = false,
  item,
  onPress,
  ...props
}: TabTriggerSlotProps & { readonly item: TabItem }) {
  const reduceMotion = useReducedMotion();
  const pressed = useSharedValue(0);
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - pressed.get() * (1 - PRESSED_SCALE) }],
  }));

  return (
    <Animated.View {...(reduceMotion ? null : { layout: CHIP_LAYOUT })} style={styles.slot}>
      <Pressable
        {...props}
        accessibilityLabel={item.label}
        accessibilityRole="tab"
        accessibilityState={{ selected: isFocused }}
        onPress={(event) => {
          if (!isFocused && Platform.OS === 'ios') void Haptics.selectionAsync();
          onPress?.(event);
        }}
        onPressIn={() => pressed.set(withSpring(1, tabBar.press))}
        onPressOut={() => pressed.set(withSpring(0, tabBar.press))}
        style={styles.hit}
      >
        <Animated.View
          {...(reduceMotion ? null : { layout: CHIP_LAYOUT })}
          style={[styles.chip, isFocused && styles.chipActive, pressStyle]}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.icon}>
            <Icon3D name={TAB_ICONS[item.icon]} size={ICON_SIZE} />
          </View>
          {isFocused ? (
            <Animated.View {...(reduceMotion ? null : { entering: LABEL_IN, exiting: LABEL_OUT })} style={styles.labelBox}>
              <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.label}>{item.label}</FitText>
            </Animated.View>
          ) : null}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Sized by its content, never stretched: a slot that grew to fill the bar left the chip at one
  // end of it and an empty gap at the other.
  slot: {
    minWidth: layout.minTouchTarget,
    flexShrink: 1,
  },
  hit: {
    minWidth: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    height: CHIP_HEIGHT,
    minWidth: CHIP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: CHIP_HEIGHT / 2,
    borderCurve: 'continuous',
  },
  chipActive: {
    paddingHorizontal: spacing.md,
    backgroundColor: light.tabActiveFill,
  },
  icon: { flexShrink: 0 },
  // The name gives way before the icon, shrinking a little to fit rather than ending in an ellipsis.
  labelBox: { flexShrink: 1, minWidth: 0 },
  label: {
    ...typography.tabLabel,
    color: light.tabActiveInk,
  },
});
