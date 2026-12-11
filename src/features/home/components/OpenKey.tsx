import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { colors, light } from '@/theme/tokens';
import { dp } from '@/theme/density';

const KEY = dp(32);

/**
 * A small round key with an arrow pointing up and out, at the end of a Home row: it says the row opens
 * more (as the Perps tiles' open key does). Decorative: the whole row is the button and names what it
 * opens, so screen readers skip it.
 */
export function OpenKey() {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.key}>
      <Ionicons color={colors.textPrimary} name="arrow-up-outline" size={dp(16)} style={styles.arrow} />
    </View>
  );
}

const styles = StyleSheet.create({
  // A flat grey key on the white row (neutral 3), the arrow in the primary ink (15.2:1 on it).
  key: { width: KEY, height: KEY, alignItems: 'center', justifyContent: 'center', borderRadius: KEY / 2, backgroundColor: light.newsChip },
  arrow: { transform: [{ rotate: '45deg' }] },
});
