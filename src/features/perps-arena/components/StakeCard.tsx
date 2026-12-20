import { StyleSheet, Text, View } from 'react-native';

import { Skeleton } from '@/components/feedback/Skeleton';
import { RollingText } from '@/components/motion/RollingText';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { arenaPot, type Tier } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, light, radii, spacing, typography } from '@/theme/tokens';

import { PoolArt } from './ArenaArt';
import { WaitingFaces } from './WaitingFaces';

const LIP = dp(4);
const FACES = dp(28);
/** The waiting count's placeholder: a short pill on the count's own line. */
const COUNT_WIDTH = dp(64);
const COUNT_HEIGHT = dp(12);
/** The small button's 32 face and 4 lip reach the 48 touch target (not scaled) with 6 above and below. */
const HIT_SLOP = { top: 6, bottom: 6 } as const;

/**
 * One quick-match pool as a game tile: its PvP cover on top, then what the winner takes, the players waiting
 * in this pool (cat faces and the live count), and the entry stake on the card's own button. All from the
 * lobby: the prize is both stakes (`arenaPot`), the count is the server's waiting count for this stake.
 */
export function StakeCard({ count, index, loading, locked, onPlay, tier, unit }: {
  readonly count: number | undefined;
  readonly index: number;
  readonly loading: boolean;
  readonly locked: boolean;
  readonly onPlay: () => void;
  readonly tier: Tier;
  /** `test USDC` on devnet, `paper USDC` on a paper network (`arenaUnit`). */
  readonly unit: string;
}) {
  const pot = arenaPot(tier);
  // Until the lobby has answered (or while it reconnects with nothing to show), the count is a placeholder, never a status word.
  const players = count === undefined ? null : `${count} waiting`;
  return (
    <View style={styles.lip}>
      <View style={styles.card}>
        <View style={styles.cover}><PoolArt tier={tier} /></View>
        {/* Two lines, split left and right: the prize's name and the count over the prize and the faces. */}
        <View accessibilityLabel={`Prize ${pot} ${unit}${players === null ? '' : `, ${players}`}`} accessible style={styles.body}>
          <View style={styles.line}>
            <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.caption}>Prize</Text>
            <View style={styles.countBox}>
              {players === null
                ? <Skeleton height={COUNT_HEIGHT} radius={radii.pill} width={COUNT_WIDTH} />
                : <RollingText anchor="right" style={styles.count} text={players} />}
            </View>
          </View>
          <View style={[styles.line, styles.figures]}>
            <FitText containerStyle={styles.potBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} style={styles.pot}>
              {`${pot} ${unit}`}
            </FitText>
            {count ? <WaitingFaces count={count} ring={light.sheet} seed={index} /> : null}
          </View>
        </View>
        <ChunkyButton
          accessibilityHint={`Finds an opponent at ${tier} ${unit} each`}
          accessibilityLabel={`Play for ${tier} ${unit}`}
          hitSlop={HIT_SLOP}
          interactionLocked={locked}
          label={`${tier} ${unit}`}
          loading={loading}
          onPress={onPlay}
          size="small"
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
  // 8 in on every side; the cover, the two lines and the button 8 apart.
  card: {
    gap: spacing.xs, padding: spacing.xs, backgroundColor: light.sheet,
    borderRadius: radii.lg, borderCurve: 'continuous',
  },
  cover: { borderRadius: radii.lg - spacing.xs, borderCurve: 'continuous', overflow: 'hidden' },
  // The text sits 8 further in, on the button face's own inset.
  body: { paddingHorizontal: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // The faces' height is held whether anyone is waiting or not, so the card never changes height.
  figures: { minHeight: FACES },
  caption: { ...interfaceType.footnote, flexShrink: 0, color: colors.textSecondary },
  countBox: { flex: 1, minWidth: 0, alignItems: 'flex-end' },
  count: { ...interfaceType.figureFootnote, color: colors.textSecondary, textAlign: 'right' },
  potBox: { flex: 1, minWidth: 0 },
  // The prize as Home's tiles set a price: Poppins SemiBold 17, the brand's round face at a weight between the
  // thin body and the heavy headline, tabular so a figure keeps its width. 16.9:1 on white.
  pot: { ...typography.tilePrice, color: light.text },
});
