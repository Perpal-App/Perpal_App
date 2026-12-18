import { StyleSheet, Text, View } from 'react-native';

import { paperPnl, type GameView } from '@/integrations/perps-arena/game';
import { interfaceType, light, spacing } from '@/theme/tokens';

import { signedPnl } from '../markSeries';

function Score({ label, value }: { label: string; value: string | undefined }) {
  const sign = BigInt(value ?? '0');
  const ink = sign === 0n ? light.text : sign > 0n ? light.positive : light.negative;
  return (
    <View accessible style={styles.score}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, { color: ink }]}>{value !== undefined ? signedPnl(value) : '—'}</Text>
    </View>
  );
}

export function PnlRow({ game }: { game: GameView }) {
  const other = game.result ? paperPnl(game.result.opponentEquity) : game.opponentPnl;
  return (
    <View style={styles.row}>
      <Score label="Your PnL" value={paperPnl(game.equity)} />
      <Score label="Opponent PnL" value={other} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  score: { gap: spacing.xxs, flexGrow: 1, flexBasis: '45%', maxWidth: '100%' },
  label: { ...interfaceType.footnote, color: light.textSecondary },
  value: { ...interfaceType.figureStrong, fontVariant: ['tabular-nums'] },
});
