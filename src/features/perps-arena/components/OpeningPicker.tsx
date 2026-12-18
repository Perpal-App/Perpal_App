import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import type { GameView, Move, PaperOrder } from '@/integrations/perps-arena/game';
import { dp, textCap } from '@/theme/density';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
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

const ARROW = dp(20);

/**
 * The side pick in the last seconds before the round, over the chart: the count large in the centre (rolling
 * as it ticks, held to one width), the terms on a quiet chip, and Long and Short side by side, each with its
 * 3D arrow. One tap locks it; the chosen side's button holds its loader while the pick is confirmed, so the
 * layout never changes. Nothing is written beside it: the title and the buttons say it.
 */
export function OpeningPicker({ game, order, seconds, submitting, offline, ready, onPick }: Props) {
  const side = submitting ?? game.pending;
  const locked = game.atStart && game.sequence > 0;
  const title = side ? (locked ? (side === 'long' ? 'Long locked' : 'Short locked') : 'Locking…') : 'Pick your side';
  const terms = `${dollars(order.margin)} · ${order.leverage}×`;
  const hint = `Locks ${terms} for the first live mark. It cannot be changed.`;
  const open = ready && !offline && !side;
  return (
    <View style={styles.content}>
      <Text accessibilityLiveRegion="polite" accessibilityRole="header" maxFontSizeMultiplier={textCap(1.15)} style={styles.title}>
        {title}
      </Text>
      <View accessibilityLabel={`${seconds} seconds to start`} accessible style={styles.count}>
        <RollingText style={styles.digit} text={String(seconds)} />
      </View>
      <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={styles.terms}>{terms}</Text>
      <View style={styles.row}>
        <ChunkyButton
          accessibilityHint={hint}
          icon={<Icon3D grounded name="pump" size={ARROW} />}
          interactionLocked={!open}
          label="Long"
          loading={side === 'long' && !locked}
          onPress={() => onPick('long')}
          releaseOnUI
          size="compact"
          style={styles.half}
          variant="green"
        />
        <ChunkyButton
          accessibilityHint={hint}
          icon={<Icon3D grounded name="dump" size={ARROW} />}
          interactionLocked={!open}
          label="Short"
          loading={side === 'short' && !locked}
          onPress={() => onPick('short')}
          releaseOnUI
          size="compact"
          style={styles.half}
          variant="red"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  title: { ...typography.cardTitle, color: light.text, textAlign: 'center' },
  // The count's box is held at two digits' width, so 10 to 9 does not move the title or the buttons.
  count: { minWidth: dp(96), alignItems: 'center' },
  digit: { ...typography.balance, fontVariant: ['tabular-nums'], color: light.link },
  // The terms on the field grey, the primary ink on it 14.8:1.
  terms: {
    ...typography.chipLabel, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: dp(3),
    borderRadius: radii.pill, backgroundColor: colors.surfaceElevated, color: light.text, fontVariant: ['tabular-nums'],
  },
  row: { flexDirection: 'row', gap: spacing.xs, alignSelf: 'stretch' },
  half: { flex: 1, minHeight: layout.minTouchTarget },
});
