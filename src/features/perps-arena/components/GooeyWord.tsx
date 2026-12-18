import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { dp, textCap } from '@/theme/density';
import { light, typography } from '@/theme/tokens';

/** The edge's width round every letter, and how far the lip drops below the face. */
const EDGE = dp(4);
const LIP = dp(5);
/** Twelve copies round a circle make the edge: round at every corner, so the letters read soft and gooey. */
const RING: readonly (readonly [number, number])[] = Array.from({ length: 12 }, (_, index) => {
  const angle = (index * Math.PI) / 6;
  return [Math.cos(angle) * EDGE, Math.sin(angle) * EDGE] as const;
});
const CAP = textCap(1.1);

/**
 * One big word as game lettering, built from the bundled Poppins Bold rather than drawn: the word in a solid
 * face, a thick edge round every letter (copies of the word set in a ring, so every corner of the edge is
 * round and neighbouring letters melt together), and the same edge dropped below as a lip, in the stage's
 * darkest violet. Flat colours, no gradient or sheen. Static: one layout, no animation of its own.
 * Decorative where it sits (the stage hides it); the card names the result for screen readers.
 */
export const GooeyWord = memo(function GooeyWord({ face, text }: { readonly face: string; readonly text: string }) {
  const copy = (key: string, x: number, y: number) => (
    <Text key={key} maxFontSizeMultiplier={CAP} numberOfLines={1}
      style={[styles.word, styles.copy, { color: light.arenaStage.shoutEdge, transform: [{ translateX: x }, { translateY: y }] }]}>
      {text}
    </Text>
  );
  return (
    <View style={styles.box}>
      {RING.map(([x, y], index) => copy(`l${index}`, x, y + LIP))}
      {copy('lip', 0, LIP + EDGE)}
      {RING.map(([x, y], index) => copy(`e${index}`, x, y))}
      <Text maxFontSizeMultiplier={CAP} numberOfLines={1} style={[styles.word, { color: face }]}>{text}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  // Room for the edge on every side and the lip below, so nothing of the lettering is cut.
  box: { paddingHorizontal: EDGE, paddingTop: EDGE, paddingBottom: EDGE + LIP },
  word: { ...typography.shout, includeFontPadding: false },
  copy: { position: 'absolute', left: EDGE, top: EDGE },
});
