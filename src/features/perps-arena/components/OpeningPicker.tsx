import { StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/ui/ChunkyButton';
import type { GameView, Move, PaperOrder } from '@/integrations/perps-arena/game';
import { interfaceType, layout, light, spacing, typography } from '@/theme/tokens';
import { dollars } from '../markSeries';

type Props = {
  game: GameView;
  order: PaperOrder;
  seconds: number;
  submitting: Move | undefined;
  offline: boolean;
  ready: boolean;
  onPick: (side: 'long' | 'short') => void;
};

export function OpeningPicker({ game, order, seconds, submitting, offline, ready, onPick }: Props) {
  const side = submitting ?? game.pending;
  const label = side === 'long' ? 'Long' : 'Short';
  const title = offline ? 'Reconnecting…' : side
    ? game.atStart && game.sequence > 0 ? label + ' locked' : 'Locking ' + label + '…'
    : ready ? 'Lock your side' : 'Checking setup…';
  const terms = dollars(order.margin) + ' margin · ' + order.leverage + '×';
  const hint = 'Locks ' + terms + ' for the first live BTC mark. Cannot be changed.';
  const disabled = !ready || offline || !!side;

  return (
    <View style={styles.content}>
      <Text accessibilityLiveRegion="polite" style={styles.title}>{title}</Text>
      <Text style={styles.terms}>{terms}</Text>
      <Text style={styles.digit} accessibilityLabel={seconds + ' seconds to start'}>{seconds}</Text>
      <View style={styles.row}>
        <ChunkyButton releaseOnUI label="Long" variant="green" disabled={disabled}
          accessibilityHint={hint} style={styles.half} onPress={() => onPick('long')} />
        <ChunkyButton releaseOnUI label="Short" variant="red" disabled={disabled}
          accessibilityHint={hint} style={styles.half} onPress={() => onPick('short')} />
      </View>
      <Text style={styles.note}>
        {side ? 'Entry uses the first live BTC mark.' : 'One tap locks your side for 30s. Skip to stay flat.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  title: { ...typography.cardHeading, color: light.text, textAlign: 'center' },
  terms: { ...interfaceType.figureStrong, color: light.text, textAlign: 'center' },
  digit: { ...typography.balance, fontVariant: ['tabular-nums'], color: light.link },
  row: { flexDirection: 'row', gap: spacing.sm, alignSelf: 'stretch' },
  half: { flex: 1, minHeight: layout.minTouchTarget },
  note: { ...interfaceType.footnote, color: light.textSecondary, textAlign: 'center' },
});
