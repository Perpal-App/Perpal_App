import { StyleSheet, Text, View } from 'react-native';

import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { arenaPot, type Tier } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, light, radii, spacing } from '@/theme/tokens';

import { PoolArt } from './ArenaArt';
import { WaitingFaces } from './WaitingFaces';

const LIP = dp(4);
const FACES = dp(28);

/**
 * One quick-match pool as a game tile: its PvP cover on top, then what the winner takes, the players waiting
 * in this pool (cat faces and the live count), and the entry stake on the card's own button. All from the
 * lobby: the prize is both stakes (`arenaPot`), the count is the server's waiting count for this stake.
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
        <View style={styles.cover}><PoolArt tier={tier} /></View>
        <View accessibilityLabel={`Prize ${pot} USDC, ${players}`} accessible style={styles.body}>
          <View style={styles.prize}>
            <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.caption}>Prize</Text>
            <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} style={styles.pot}>{`${pot} USDC`}</FitText>
          </View>
          <View style={styles.players}>
            <WaitingFaces count={count ?? 0} ring={light.sheet} seed={index} />
            <View style={styles.countBox}>
              <RollingText style={styles.count} text={players} />
            </View>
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
  // A white card on a grey lip, the app's raised card; 24 corners, its cover 8 in with 16 corners.
  lip: {
    flexBasis: '45%', flexGrow: 1, paddingBottom: LIP,
    borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.neutralLip,
  },
  card: {
    gap: spacing.sm, padding: spacing.xs, paddingBottom: spacing.sm, backgroundColor: light.sheet,
    borderRadius: radii.lg, borderCurve: 'continuous',
  },
  cover: { borderRadius: radii.lg - spacing.xs, borderCurve: 'continuous', overflow: 'hidden' },
  // The text lines up with the button's face, 8 in from the cover's edge.
  body: { gap: spacing.xs, paddingHorizontal: spacing.xs },
  prize: { gap: 0 },
  caption: { ...interfaceType.footnote, color: colors.textSecondary },
  pot: { ...interfaceType.figureLead, color: light.text },
  players: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: FACES },
  countBox: { flex: 1, minWidth: 0 },
  count: { ...interfaceType.figureCaption, color: colors.textSecondary },
});
