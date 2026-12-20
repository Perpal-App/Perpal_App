import { useIsFocused } from 'expo-router';
import { memo, useEffect, type ComponentType } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, ZoomIn, ZoomOut, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import type { AvatarProps } from '@/components/brand/catAvatars';
import { RollingText } from '@/components/motion/RollingText';
import { FitText } from '@/components/ui/FitText';
import { paperPnl, type GameView } from '@/integrations/perps-arena/game';
import { dp, textCap } from '@/theme/density';
import { colors, light, motion, radii, spacing, typography } from '@/theme/tokens';

import { pnlCents, signedPnl } from '../markSeries';
import { ArenaPlayer } from './ArenaArt';

const FACE = dp(22);
/** The live reaction: big enough to read as a face at a glance, set on the key's corner like a sticker. */
const REACTION = dp(36);
const BOUNCE = dp(3);
const SHAKE = dp(1.5);
const REACT = motion.arena.reaction;
const REACT_IN = ZoomIn.springify().duration(REACT.popIn.duration).dampingRatio(REACT.popIn.dampingRatio);
const REACT_OUT = ZoomOut.duration(REACT.outMs).easing(Easing.in(Easing.quad));

type Reaction = 'laugh' | 'cry';

/**
 * A live 3D reaction on a key's top corner: the leader laughs (a quick bounce and wiggle), the side behind
 * cries (a slow sobbing shake that droops), each on its own loop only while the screen is in front. When the
 * lead changes hands the faces spring in and out. Under reduce motion they simply change. Decorative.
 */
function ReactionFace({ reaction }: { readonly reaction: Reaction }) {
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const loop = useSharedValue(0);
  useEffect(() => {
    if (!focused || reduceMotion) return;
    const ms = reaction === 'laugh' ? REACT.laughMs : REACT.cryMs;
    loop.set(withRepeat(withTiming(1, { duration: ms / 2, easing: Easing.inOut(Easing.sin) }), -1, true));
    return () => { cancelAnimation(loop); loop.set(0); };
  }, [focused, loop, reaction, reduceMotion]);
  const style = useAnimatedStyle(() => {
    const t = loop.get();
    return reaction === 'laugh'
      ? { transform: [{ translateY: -BOUNCE * t }, { rotate: `${(t - 0.5) * 16}deg` }] }
      : { transform: [{ translateX: (t - 0.5) * SHAKE * 2 }, { translateY: SHAKE * t }, { rotate: `${-4 - 4 * t}deg` }] };
  });
  return (
    <Animated.View entering={REACT_IN} exiting={REACT_OUT} style={styles.reaction}>
      {/* The entrance owns this view's transform, so the loop goes on the view inside it. */}
      <Animated.View style={style}>
        <Icon3D name={reaction === 'laugh' ? 'laughFace' : 'cryFace'} size={REACTION} />
      </Animated.View>
    </Animated.View>
  );
}

/**
 * One side's PnL on a white key: the player's cat and name, then the figure to the cent in the brand's round
 * face (Poppins SemiBold 17, tabular), rolling digit by digit as it changes, in the deep gain or loss ink
 * (7.1:1 and 7.6:1 on white) or the primary ink when flat; and, while one side is ahead, its live reaction on
 * the key's top corner. The sign is printed, so colour is never the only signal. One height whatever it shows.
 */
function Score({ face, label, reaction, value }: {
  face: ComponentType<AvatarProps>;
  label: string;
  reaction: Reaction | null;
  value: string | undefined;
}) {
  // The colour follows the figure as shown (to the cent), so a sub-cent score is flat in text and ink alike.
  const sign = value === undefined ? 0n : pnlCents(value);
  const text = value === undefined ? '—' : signedPnl(value);
  const standing = reaction === 'laugh' ? ', leading' : reaction === 'cry' ? ', behind' : '';
  return (
    <View accessibilityLabel={`${label}, ${text}${standing}`} accessible style={styles.key}>
      <View style={styles.head}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.face}>
          <ArenaPlayer face={face} size={FACE} />
        </View>
        <FitText containerStyle={styles.labelBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.label}>
          {label}
        </FitText>
      </View>
      <RollingText style={sign === 0n ? styles.value : sign > 0n ? styles.up : styles.down} text={text} />
      {reaction ? <ReactionFace key={reaction} reaction={reaction} /> : null}
    </View>
  );
}

type Faces = { readonly you: ComponentType<AvatarProps>; readonly opponent: ComponentType<AvatarProps> };

/**
 * Your PnL and your opponent's, side by side as two white keys on one grey band (the trade card's fields),
 * each with that player's cat from the stage and a live reaction while one side leads. Memoised on the two
 * figures, so the round clock never redraws it.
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
  const you: Reaction | null = lead > 0n ? 'laugh' : lead < 0n ? 'cry' : null;
  const them: Reaction | null = lead < 0n ? 'laugh' : lead > 0n ? 'cry' : null;
  return (
    <View style={styles.band}>
      <Score face={faces.you} label="You" reaction={you} value={mine} />
      <Score face={faces.opponent} label="Opponent" reaction={them} value={theirs} />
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
  // Stops short of the reaction on the corner, so the name never runs under it.
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, paddingRight: REACTION - dp(6) - spacing.sm },
  face: { flexShrink: 0 },
  labelBox: { flex: 1 },
  // 6.0:1 on white.
  label: { ...typography.statLabel, color: light.textSecondary },
  value: { ...typography.tilePrice, color: light.text },
  up: { ...typography.tilePrice, color: light.tileGain },
  down: { ...typography.tilePrice, color: light.tileLoss },
  // On the key's top-right corner, standing a little out of it into the band's padding (never past the gap
  // between the keys), clear of the name and the figure; it takes no room in the layout.
  reaction: { position: 'absolute', top: -dp(10), right: -dp(6) },
});
