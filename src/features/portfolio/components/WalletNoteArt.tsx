import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet } from 'react-native';

import { light } from '@/theme/tokens';

const art = light.walletArt;

/**
 * The balance card's finish, the way a metal card catches the light: a subtle silver sheen running
 * diagonally from the top left, a soft band and a fainter one lower down, with no hard edge. No print on
 * it (the dollar sign is gone). Static and memoised: it draws once and never redraws with the balance.
 */
export const WalletNoteArt = memo(function WalletNoteArt() {
  return (
    <LinearGradient
      accessibilityElementsHidden
      colors={art.sheen}
      end={{ x: 1, y: 1 }}
      importantForAccessibility="no-hide-descendants"
      locations={[0, 0.35, 0.6, 1]}
      pointerEvents="none"
      start={{ x: 0, y: 0 }}
      style={StyleSheet.absoluteFill}
    />
  );
});
