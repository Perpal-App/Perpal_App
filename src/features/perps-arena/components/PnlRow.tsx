import { memo, type ComponentType } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import type { AvatarProps } from '@/components/brand/catAvatars';
import { RollingText } from '@/components/motion/RollingText';
import { paperPnl, type GameView } from '@/integrations/perps-arena/game';
import { dp, textCap } from '@/theme/density';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';

import { pnlCents, signedPnl } from '../markSeries';
import { ArenaPlayer } from './ArenaArt';

const FACE = dp(22);
const CROWN = dp(20);
const MOOD = motion.arena.mood;
const CROWN_IN = ZoomIn.springify().duration(MOOD.popIn.duration).dampingRatio(MOOD.popIn.dampingRatio);
const CROWN_OUT = FadeOut.duration(MOOD.outMs);

/**
 * One side's PnL on a white key: the player's cat and name on the first line (a 3D crown at its end while
 * that side leads), then the figure to the cent in the brand's round face (Poppins SemiBold 17, tabular),
 * rolling digit by digit as it changes, in the deep gain or loss ink (7.1:1 and 7.6:1 on white) or the primary
 * ink when flat. The sign is printed, so colour is never the only signal. One height whatever it shows.
 */
function Score({ face, label, leads, trails, value }: {
  face: ComponentType<AvatarProps>;
  label: string;
  leads: boolean;
  /** Behind the other side: the key takes the subtle red. */
  trails: boolean;
  value: string | undefined;
}) {
  // The colour follows the figure as shown (to the cent), so a sub-cent score is flat in text and ink alike.
  const sign = value === undefined ? 0n : pnlCents(value);
  const text = value === undefined ? '—' : signedPnl(value);
  return (
    <View accessibilityLabel={`${label}, ${text}${leads ? ', leading' : trails ? ', behind' : ''}`} accessible
      style={[styles.key, trails && styles.trailing]}>
      <View style={styles.head}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.face}>
          <ArenaPlayer face={face} size={FACE} />
        </View>
        <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.label}>{label}</Text>
        {/* Held whether the crown shows or not, so the name never moves when the lead changes hands. */}
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.crown}>
          {leads ? (
            <Animated.View entering={CROWN_IN} exiting={CROWN_OUT}>
              <Icon3D grounded name="crown" size={CROWN} />
            </Animated.View>
          ) : null}
        </View>
      </View>
      <RollingText style={sign === 0n ? styles.value : sign > 0n ? styles.up : styles.down} text={text} />
    </View>
  );
}

type Faces = { readonly you: ComponentType<AvatarProps>; readonly opponent: ComponentType<AvatarProps> };

/**
 * Your PnL and your opponent's, side by side as two white keys on one grey band (the trade card's fields),
 * each with that player's cat from the stage. Memoised on the two figures, so the round clock never redraws it.
 */
export const PnlRow = memo(function PnlRow({ faces, game }: { faces: Faces; game: GameView }) {
  const other = game.result ? paperPnl(game.result.opponentEquity) : game.opponentPnl;
  return <PnlPair faces={faces} mine={paperPnl(game.equity)} theirs={other} />;
}, (a, b) => a.faces.you === b.faces.you && a.faces.opponent === b.faces.opponent &&
  a.game.equity === b.game.equity && a.game.opponentPnl === b.game.opponentPnl &&
  a.game.result?.opponentEquity === b.game.result?.opponentEquity);

function PnlPair({ faces, mine, theirs }: { faces: Faces; mine: string | undefined; theirs: string | undefined }) {
  // Who leads, to the cent as shown; nobody while either figure is unknown or they are level.
  const lead = mine === undefined || theirs === undefined ? 0n : pnlCents(mine) - pnlCents(theirs);
  return (
    <View style={styles.band}>
      <Score face={faces.you} label="You" leads={lead > 0n} trails={lead < 0n} value={mine} />
      <Score face={faces.opponent} label="Opponent" leads={lead < 0n} trails={lead > 0n} value={theirs} />
    </View>
  );
}

const styles = StyleSheet.create({
  // The trade card's band: the field grey, 8 in, 24 corners, white keys on it.
  band: {
    flexDirection: 'row', gap: spacing.xs, padding: spacing.xs, backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg, borderCurve: 'continuous',
  },
  // 16 corners (the band's 24 less its 8), 12 in.
  key: {
    flex: 1, minWidth: 0, gap: spacing.xxs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs,
    backgroundColor: light.sheet, borderRadius: radii.md, borderCurve: 'continuous',
  },
  // The side behind: the red state layer over the key's white (loss ink 6.4:1, name 5.1:1 on it).
  trailing: { backgroundColor: light.tileLossKey },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs },
  face: { flexShrink: 0 },
  // 6.0:1 on white.
  label: { ...typography.statLabel, flex: 1, minWidth: 0, color: light.textSecondary },
  crown: { width: CROWN, height: CROWN, flexShrink: 0 },
  value: { ...typography.tilePrice, color: light.text },
  up: { ...typography.tilePrice, color: light.tileGain },
  down: { ...typography.tilePrice, color: light.tileLoss },
});
