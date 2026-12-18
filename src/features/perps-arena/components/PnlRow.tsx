import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { RollingText } from '@/components/motion/RollingText';
import { paperPnl, type GameView } from '@/integrations/perps-arena/game';
import { textCap } from '@/theme/density';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { pnlCents, signedPnl } from '../markSeries';

/**
 * One side's PnL on the field grey: its name, then the figure in the brand's round face (Poppins SemiBold 17,
 * tabular), rolling digit by digit as it changes, in the deep gain or loss ink (`tileGain`, `tileLoss`: 5.6:1 and 6.0:1 on the grey) or the
 * primary ink at zero. The sign is printed, so colour is never the only signal. Fixed height whatever it shows.
 */
function Score({ label, value }: { label: string; value: string | undefined }) {
  // The colour follows the figure as shown (to the cent), so a sub-cent score is flat in text and ink alike.
  const sign = value === undefined ? 0n : pnlCents(value);
  const text = value === undefined ? '—' : signedPnl(value);
  return (
    <View accessibilityLabel={`${label}, ${text}`} accessible style={styles.tile}>
      <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.label}>{label}</Text>
      <RollingText style={sign === 0n ? styles.value : sign > 0n ? styles.up : styles.down} text={text} />
    </View>
  );
}

/** Your PnL and your opponent's, side by side. Memoised on the two figures, so the round clock never redraws it. */
export const PnlRow = memo(function PnlRow({ game }: { game: GameView }) {
  const other = game.result ? paperPnl(game.result.opponentEquity) : game.opponentPnl;
  return <PnlPair mine={paperPnl(game.equity)} theirs={other} />;
}, (a, b) => a.game.equity === b.game.equity && a.game.opponentPnl === b.game.opponentPnl &&
  a.game.result?.opponentEquity === b.game.result?.opponentEquity);

function PnlPair({ mine, theirs }: { mine: string | undefined; theirs: string | undefined }) {
  return (
    <View style={styles.row}>
      <Score label="You" value={mine} />
      <Score label="Opponent" value={theirs} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.xs },
  // The field grey on the white card, 16 corners (the card's 32 less its 16 padding), 12 in.
  tile: {
    flex: 1, minWidth: 0, gap: spacing.xxs, padding: spacing.sm,
    backgroundColor: colors.surfaceElevated, borderRadius: radii.md, borderCurve: 'continuous',
  },
  label: { ...typography.statLabel, color: colors.textSecondary },
  value: { ...typography.tilePrice, color: light.text },
  up: { ...typography.tilePrice, color: light.tileGain },
  down: { ...typography.tilePrice, color: light.tileLoss },
});
