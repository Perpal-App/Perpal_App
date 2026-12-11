import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { gradients } from '@/theme/tokens';

/**
 * The blur on iOS, strongest at the top: three stacked native blur layers whose heights step down, so a
 * point near the status bar sits under all three and one at the band's foot under only the faint first.
 * Few on purpose: each is a system-composited material, and three keep scrolling at full frame rate.
 */
const LAYERS = [
  { fraction: 1, intensity: 6 },
  { fraction: 0.72, intensity: 10 },
  { fraction: 0.44, intensity: 16 },
] as const;
const IOS = Platform.OS === 'ios';

/**
 * The screen's top edge, as other apps soften it: content scrolling up under the status bar goes soft
 * and fades into the page instead of meeting a hard line. iOS gets a real Gaussian blur, a short stack
 * of native blur layers, graded to nothing at the band's foot. Android gets the feather alone (the page
 * colour fading out), because a live blur there re-renders the content behind it on every scrolled frame
 * and costs frames on mid and low phones. Static: it never re-renders while the page moves, and it
 * takes no touches.
 */
export const TopEdgeBlur = memo(function TopEdgeBlur({ height }: { readonly height: number }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[styles.band, { height }]}
    >
      {IOS ? LAYERS.map((layer) => (
        <BlurView
          intensity={layer.intensity}
          key={layer.fraction}
          style={[styles.layer, { height: `${layer.fraction * 100}%` }]}
          tint="light"
        />
      )) : null}
      <LinearGradient
        colors={gradients.topEdge.colors}
        end={{ x: 0.5, y: 1 }}
        locations={gradients.topEdge.locations}
        start={{ x: 0.5, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  band: { position: 'absolute', top: 0, right: 0, left: 0 },
  layer: { position: 'absolute', top: 0, right: 0, left: 0 },
});
