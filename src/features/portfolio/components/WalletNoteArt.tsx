import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Text as SvgText } from 'react-native-svg';

import { fonts } from '@/theme/fonts';
import { light } from '@/theme/tokens';

const art = light.walletArt;

/**
 * The balance card's print, the way a credit card carries its art: one dollar sign the height of the
 * card, like a poster on a wall, in white at low opacity, its sides fading into the face; over it a
 * subtle silver sheen running diagonally from the top left, as light catches a metal card.
 *
 * No frame, no lines, no container: the sign alone, whole, about 80% of the card's height. Drawn on a
 * 400 × 240 board fitted inside the card (`meet`), so the whole sign shows on every phone. Static and memoised: it draws once and never
 * redraws with the balance.
 */
export const WalletNoteArt = memo(function WalletNoteArt() {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg height="100%" preserveAspectRatio="xMidYMid meet" viewBox="0 0 400 240" width="100%">
        {/* The whole sign inside the card, bar ends included (about 23 to 216 of the 240), centred. */}
        <SvgText fill={art.mark} fontFamily={fonts.bold} fontSize={210} textAnchor="middle" x={200} y={191}>$</SvgText>
      </Svg>
      {/* The sides fade into the card's face. */}
      <LinearGradient colors={[art.face, art.clear]} end={{ x: 1, y: 0 }} start={{ x: 0, y: 0 }} style={[styles.fade, styles.left]} />
      <LinearGradient colors={[art.clear, art.face]} end={{ x: 1, y: 0 }} start={{ x: 0, y: 0 }} style={[styles.fade, styles.right]} />
      {/* The silver sheen: a soft band from the top left and a fainter one lower down, no hard edge. */}
      <LinearGradient
        colors={art.sheen}
        end={{ x: 1, y: 1 }}
        locations={[0, 0.35, 0.6, 1]}
        start={{ x: 0, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  fade: { position: 'absolute', top: 0, bottom: 0, width: '28%' },
  left: { left: 0 },
  right: { right: 0 },
});
