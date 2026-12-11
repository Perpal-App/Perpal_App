import { StyleSheet, View } from 'react-native';
import { colors, light } from '@/theme/tokens';

/**
 * Profile's full-screen background: plain solid brand violet behind the status bar and above the
 * sheet, and the sheet's own colour across the lower half. The background reaches past the safe
 * area at both ends, so without the lower half the violet showed under the home indicator, below
 * where the sheet stops. The sheet always starts well inside the top half, so the seam is hidden.
 */
export function ProfileBackdrop() {
  return (
    <View style={styles.fill}>
      <View style={styles.lower} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: light.profileBand },
  lower: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    height: '50%',
    backgroundColor: colors.background,
  },
});
