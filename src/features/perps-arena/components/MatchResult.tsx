import { useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing, FadeIn, FadeOut, ZoomIn, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withSequence,
  withTiming,
} from 'react-native-reanimated';

import { AVATARS, avatarForAddress } from '@/components/brand/catAvatars';
import { CARD_RESIZE } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { showAppToast } from '@/storage/appToast';
import { dp } from '@/theme/density';
import { light, motion, radii, spacing, typography } from '@/theme/tokens';

import { arenaFace } from './ArenaArt';
import { ButtonCountdown } from './ButtonCountdown';
import type { MatchProps } from './LiveMatch';
import { PnlRow } from './PnlRow';
import { ResultStage } from './ResultStage';
import { SettlementActions, SettlementKey, votingSeconds } from './Settlement';

/** The cover's least height: the large face-off and its pill with room around them. */
const COVER_MIN = dp(200);
const BUTTON_IN = FadeIn.duration(motion.valueFadeMs);
const BUTTON_OUT = FadeOut.duration(motion.arena.avatarOutMs);
const WIN = motion.arena.win;
const ART_IN = motion.arena.artIn;
const TITLE_POP = ZoomIn.springify().duration(WIN.crownIn.duration).dampingRatio(WIN.crownIn.dampingRatio)
  .delay(ART_IN.duration + WIN.crownDelayMs);
const TITLE_IN = FadeIn.duration(motion.valueFadeMs);

/**
 * A win's payout key powering up: once the crown has landed it swells and settles back on the UI thread
 * (scale only). Anything else, or reduce motion, leaves it still.
 */
function PowerUp({ children, on }: { readonly children: ReactNode; readonly on: boolean }) {
  const reduceMotion = useReducedMotion();
  const pop = useSharedValue(0);
  useEffect(() => {
    if (!on || reduceMotion) return;
    pop.set(withDelay(WIN.payoutDelayMs, withSequence(
      withTiming(1, { duration: WIN.payoutPulseMs, easing: Easing.out(Easing.quad) }),
      withTiming(0, { duration: WIN.payoutPulseMs * 2, easing: Easing.inOut(Easing.quad) }),
    )));
  }, [on, pop, reduceMotion]);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 + pop.get() * 0.05 }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

const outcomes = { win: 'You won', loss: 'Opponent won', tie: 'Draw', void: 'Round void' } as const;
/** How the round ended, on the stage's pill: the clock, a forfeit, no verified score, or the payout's record. */
const endings = { time: 'Time up', forfeit: 'Forfeit', feed: 'No score', receipt: 'Final' } as const;

/**
 * The round's result, built like the searching and matched cards: the face-off on the Arena stage with how
 * the round ended on its pill, the outcome as the title, both PnLs, what the stake paid (funded rounds), and
 * compact actions. Nothing else is written on the card: the MagicBlock record is a toast once it confirms,
 * and progress is a loader in the key or the button it holds. The card fills the screen; the cover takes the
 * height the rest leaves, and when an action comes or goes the parts glide to their new places.
 */
export function MatchResult(props: MatchProps) {
  const { address, seat, now, busy, offline, onAction } = props;
  const { id, game, record } = seat;
  const { result } = game;
  const confirmed = record === 'confirmed';
  const toasted = useRef(false);
  useEffect(() => {
    if (!confirmed || toasted.current) return;
    toasted.current = true;
    showAppToast({ outcome: 'success', message: 'Recorded on MagicBlock' });
  }, [confirmed]);
  if (!result) return null;
  const you = avatarForAddress(address);
  const opponent = arenaFace(AVATARS.indexOf(you) + 4);
  const seconds = votingSeconds(seat, now);
  const canReplay = result.reason !== 'feed' && seconds > 0;
  const locked = busy || offline;
  const winner = result.outcome === 'win' ? 'you' : result.outcome === 'loss' ? 'opponent' : null;
  const won = winner === 'you';

  return (
    <View style={styles.card}>
      <Animated.View layout={CARD_RESIZE} style={styles.cover}>
        <ResultStage opponent={opponent} tag={endings[result.reason]} winner={winner} you={you} />
      </Animated.View>
      <Animated.View layout={CARD_RESIZE} style={styles.inner}>
        {/* A win's title lands with a pop as the crown does; any other outcome fades in. */}
        <Animated.View entering={won ? TITLE_POP : TITLE_IN} style={styles.titleSlot}>
          <Text accessibilityLiveRegion="polite" accessibilityRole="header" style={styles.title}>
            {outcomes[result.outcome]}
          </Text>
        </Animated.View>
        {result.reason !== 'feed' && <PnlRow game={game} />}
        {seat.funding ? <PowerUp on={won}><SettlementKey seat={seat} /></PowerUp> : null}
      </Animated.View>
      <Animated.View layout={CARD_RESIZE} style={styles.actions}>
        {seat.funding ? <SettlementActions {...props} /> : (
          <>
            {canReplay && (
              <Animated.View entering={BUTTON_IN} exiting={BUTTON_OUT}>
                <ChunkyButton
                  accessibilityHint={result.requested ? 'Waiting for your opponent.'
                    : `Asks for another paper round. Open for ${seconds} seconds.`}
                  interactionLocked={locked || result.requested}
                  label={result.invited && !result.requested ? 'Accept rematch' : 'Rematch'}
                  onPress={() => onAction({ action: 'rematch', id })}
                  size="compact"
                  trailing={<ButtonCountdown ready={!result.requested} seconds={seconds} />}
                />
              </Animated.View>
            )}
            <ChunkyButton
              interactionLocked={locked}
              label={canReplay ? 'Finish' : 'Back to lobby'}
              onPress={() => onAction({ action: 'finish', id })}
              size="compact"
              variant={canReplay ? 'grey' : 'primary'}
            />
          </>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The searching card's shape: white on the page, 32 corners, its cover 8 in with 24, everything else 16 in.
  // Takes the screen's remaining height; on a short screen or at large text it keeps its content's height and
  // the screen scrolls instead.
  card: {
    flexGrow: 1, backgroundColor: light.sheet, padding: spacing.xs, paddingBottom: spacing.md, gap: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  cover: {
    flexGrow: 1, minHeight: COVER_MIN, borderRadius: radii.panel - spacing.xs, borderCurve: 'continuous', overflow: 'hidden',
  },
  inner: { gap: spacing.sm, paddingHorizontal: spacing.xs },
  // The title's entrance view hugs the text on the left, so the pop grows from the title, not the card's centre.
  titleSlot: { alignSelf: 'flex-start' },
  // The outcome in the brand face (Poppins Bold 24), 16.9:1 on white.
  title: { ...typography.cardHeading, color: light.text },
  actions: { gap: spacing.xs, paddingHorizontal: spacing.xs },
});
