import { StyleSheet, Text, View } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { arenaPot, type Tier } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, light, radii, spacing } from '@/theme/tokens';

import { WaitingFaces } from './WaitingFaces';

/** The prize grows with the stake, as a store's packs do: a coin, a stack, a bag, a chest. */
const PRIZE: Record<Tier, Icon3DName> = { '1': 'coin', '2': 'coins', '5': 'bag', '10': 'chest' };
const PRIZE_ICON = dp(56);
const LIP = dp(4);
const FACES = dp(28);

/**
 * One quick-match pool as a card, after a game store's pack: what the winner takes at the top, the prize
 * as a 3D object on a grey stage, the players waiting in this pool (cat faces and the live count), and the
 * entry stake on the card's own button. All from the lobby: the pot is both stakes (`arenaPot`), the count
 * is the server's waiting count for this stake.
 */
export function StakeCard({ count, index, loading, locked, offline, onPlay, tier }: {
  readonly count: number | undefined;
  readonly index: number;
  readonly loading: boolean;
  readonly locked: boolean;
  readonly offline: boolean;
  readonly onPlay: () => void;
  readonly tier: Tier;
}) {
  const pot = arenaPot(tier);
  const players = count === undefined ? (offline ? 'Offline' : 'Checking…') : `${count} waiting`;
  return (
    <View style={styles.lip}>
      <View style={styles.card}>
        <View accessibilityLabel={`Prize ${pot} USDC, ${players}`} accessible style={styles.head}>
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.caption}>Prize</Text>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} style={styles.pot}>{`${pot} USDC`}</FitText>
        </View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.stage}>
          <Icon3D name={PRIZE[tier]} size={PRIZE_ICON} />
        </View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.players}>
          <WaitingFaces count={count ?? 0} ring={light.sheet} seed={index} />
          <View style={styles.countBox}>
            <RollingText style={styles.count} text={players} />
          </View>
        </View>
        <ChunkyButton
          accessibilityHint={`Finds an opponent at ${tier} USDC each`}
          accessibilityLabel={`Play for ${tier} USDC`}
          interactionLocked={locked}
          label={`${tier} USDC`}
          loading={loading}
          onPress={onPlay}
          size="compact"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // A white card on a grey lip, the app's raised card; 24 corners, its stage 12 in with 12 corners.
  lip: {
    flexBasis: '45%', flexGrow: 1, paddingBottom: LIP,
    borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.neutralLip,
  },
  card: {
    gap: spacing.sm, padding: spacing.sm, backgroundColor: light.sheet,
    borderRadius: radii.lg, borderCurve: 'continuous',
  },
  head: { alignItems: 'center', paddingTop: spacing.xxs },
  caption: { ...interfaceType.footnote, color: colors.textSecondary },
  pot: { ...interfaceType.figureLead, color: light.text, textAlign: 'center' },
  // Neutral 3 on white: a stage the object stands on, never a hole in the card.
  stage: {
    alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.sm,
    backgroundColor: light.newsChip, borderRadius: radii.lg - spacing.sm, borderCurve: 'continuous',
  },
  players: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: FACES },
  countBox: { flex: 1, minWidth: 0 },
  count: { ...interfaceType.figureCaption, color: colors.textSecondary },
});
