import { StyleSheet, View } from 'react-native';
import { PerpalRoundWordmark } from '@/components/brand/PerpalRoundWordmark';
import { dp } from '@/theme/density';

/** The logotype's width: wide enough to lead the stage, narrow enough to leave the icons their room. */
const WIDTH = dp(196);

/**
 * The sign-in title under the mascot: "Perpal" alone, as the rounded logotype (`PerpalRoundWordmark`, outlined
 * Nunito ExtraBold) in the brand violet. No subtitle: the logo and the mascot say it. Read once as "Perpal".
 */
export function AuthBrandHeader() {
  return (
    <View accessibilityLabel="Perpal" accessibilityRole="header" accessible style={styles.container}>
      <PerpalRoundWordmark width={WIDTH} />
    </View>
  );
}

const styles = StyleSheet.create({
  // The brand violet on the stage's pale foot, 4.4:1 to 5.0:1.
  container: { alignItems: 'center' },
});
