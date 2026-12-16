import type { ReactNode } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { OBJECT3D_OPTICAL_LIFT } from '@/assets/svg/icons3d/Object3D';
import { AVATARS, avatarForAddress } from '@/components/brand/catAvatars';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { CopyKey } from '@/components/ui/CopyKey';
import { FitText } from '@/components/ui/FitText';
import { ARENA_TIERS, arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, light, radii, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { FaceOffArt, RoomArt, arenaFace, arenaTier, arenaTone } from './ArenaArt';
import { CodeDisplay } from './CodeBoxes';
import { StakeApproval } from './StakeApproval';

type Paired = Extract<ArenaSeat, { phase: 'paired' }>;
/** The cover's least height: the large face-off and its tag row with room around them. */
const COVER_MIN = dp(200);
/** The coins beside a stat's two lines: a little taller than both, so the object leads the key. */
const STAT_ICON = dp(40);
type Fact = readonly [label: string, value: string];

function agreement(seat: Paired): string {
  if (seat.agreed) return 'Waiting for your opponent to get ready.';
  if (seat.opponentAgreed) return 'Your opponent is ready.';
  return 'The countdown starts when you are both ready.';
}

/** A stake's place among the quick-match pools (its level bars), or null for a room's own stake. */
function level(stake: string): number | null {
  const tier = arenaTier(stake);
  return tier === null ? null : ARENA_TIERS.indexOf(tier) + 1;
}

/**
 * A seat before the round: searching for an opponent, a private room waiting for its friend, or a pair
 * getting ready. Built like the lobby's pool cards: a cover with the scene (your face, then a breathing
 * question mark until there is an opponent), the state as the title, the stake and prize on a grey panel,
 * one line on what happens next, and compact actions. Your face is your wallet's; the opponent's is a stand-in,
 * since the Arena never reveals who they are.
 */
export function Reservation({ address, network, seat, busy, error, now, onAction, onCounter }: {
  address: string | null;
  /** Which funds the match uses (`Devnet · test funds`), shown as the panel's last row. */
  network: string;
  seat: Exclude<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  error: string | null;
  onAction: (action: ArenaAction) => void;
  onCounter: (seat: Paired) => void;
}) {
  const you = avatarForAddress(address);
  const opponent = arenaFace(AVATARS.indexOf(you) + 4);
  const leave = (label: string, half = false, variant: 'grey' | 'red' = 'grey') => (
    <ChunkyButton
      interactionLocked={busy}
      label={label}
      onPress={() => onAction({ action: 'leave', id: seat.id })}
      size="compact"
      style={half ? styles.half : null}
      variant={variant}
    />
  );

  let cover: ReactNode;
  let title: string;
  let facts: readonly Fact[];
  let body: ReactNode = null;
  let actions: ReactNode;
  if (seat.phase === 'searching') {
    const single = seat.stakes.length === 1 ? seat.stakes[0]! : null;
    cover = (
      <FaceOffArt grow left={you} level={single === null ? null : level(single)} note={network} right={null} tag="Searching"
        tone={arenaTone(single ?? seat.stakes[0]!)} />
    );
    title = 'Finding an opponent';
    facts = single === null
      ? [['Stake', `${seat.stakes.join(' / ')} USDC`]]
      : [['Stake', `${single} USDC`], ['Prize', `${arenaPot(single)} USDC`]];
    actions = leave('Cancel search', false, 'red');
  } else if (seat.phase === 'inviting') {
    cover = <RoomArt friend={null} grow note={network} you={you} />;
    title = 'Invite a friend';
    facts = [['Stake', `${seat.stake} USDC each`], ['Prize', `${arenaPot(seat.stake)} USDC`]];
    // The server's own deadline for the invite, in whole minutes left (it is never renewed).
    const minutes = Math.max(1, Math.ceil((seat.expiresAt - now) / 60_000));
    body = (
      <View style={styles.codeField}>
        <View style={styles.codeHead}>
          <Text maxFontSizeMultiplier={textCap(1.15)} style={styles.codeLabel}>Room code</Text>
          <CopyKey hint="Copies the room code" label="Copy room code" value={seat.code} />
        </View>
        <CodeDisplay code={seat.code} />
        <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={textCap(1.15)} style={styles.expiry}>
          {`Expires in ${minutes} min`}
        </Text>
      </View>
    );
    actions = (
      <View style={styles.pair}>
        <ChunkyButton
          accessibilityHint="Sends the room code with your phone's share sheet"
          label="Share code"
          onPress={() => void Share.share({ message: `Join my Perps Arena room with code ${seat.code}` }).catch(() => undefined)}
          size="compact"
          style={styles.half}
        />
        {leave('Close room', true, 'red')}
      </View>
    );
  } else {
    cover = <FaceOffArt grow left={you} level={level(seat.stake)} note={network} right={opponent} tag="Matched" tone={arenaTone(seat.stake)} />;
    title = 'Opponent found';
    facts = [
      [seat.funding ? 'Devnet stake' : 'Paper stake', `${seat.stake} USDC each`],
      ['Prize', `${arenaPot(seat.stake)} USDC`],
    ];
    body = seat.funding
      ? <StakeApproval seat={seat} now={now} busy={busy} onAction={onAction} />
      : <Text accessibilityLiveRegion="polite" style={styles.note}>{agreement(seat)}</Text>;
    actions = (
      <>
        {!seat.funding && !seat.agreed && (
          <ChunkyButton
            accessibilityHint="Start a paper match once both players agree. No funds move."
            label="Ready to play"
            loading={busy}
            onPress={() => onAction({ action: 'ready', id: seat.id, revision: seat.revision })}
            size="compact"
          />
        )}
        {seat.mode === 'private' ? (
          <View style={styles.pair}>
            <ChunkyButton interactionLocked={busy} label="Change stake" onPress={() => onCounter(seat)}
              size="compact" style={styles.half} variant="grey" />
            {leave('Leave', true)}
          </View>
        ) : leave('Leave match')}
      </>
    );
  }

  return (
    <View style={styles.card}>
      <View style={styles.cover}>{cover}</View>
      <View style={styles.inner}>
        <Text accessibilityLiveRegion="polite" accessibilityRole="header" style={styles.title}>{title}</Text>
        {/*
          Stat keys, as a game's: solid faces on their own lips, white lettering. The stake in the brand violet
          with one coin, the prize in the win green with two: the prize is both stakes.
        */}
        <View style={styles.stats}>
          {facts.map(([label, value], index) => {
            const tone = index === 0 ? light.button.violet : light.button.green;
            return (
              <View accessibilityLabel={`${label}, ${value}`} accessible key={label}
                style={[styles.statLip, { backgroundColor: tone.lip }]}>
                <View style={[styles.stat, { backgroundColor: tone.face }]}>
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.statIcon}>
                    <Icon3D grounded name={index === 0 ? 'coin' : 'coinPair'} size={STAT_ICON} />
                  </View>
                  <View style={styles.statCopy}>
                    <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.statLabel, { color: tone.label }]}>
                      {label}
                    </Text>
                    <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} selectable style={[styles.statValue, { color: tone.label }]}>
                      {value}
                    </FitText>
                  </View>
                </View>
              </View>
            );
          })}
        </View>
        {body}
        {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      </View>
      <View style={styles.actions}>{actions}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The lobby's room card: white on the page, 32 corners, its cover 8 in with 24, everything else 16 in.
  // Takes the screen's remaining height (the scroll content grows to the viewport); on a short screen or
  // at large text it keeps its content's height and the screen scrolls instead.
  card: {
    flexGrow: 1, backgroundColor: light.sheet, padding: spacing.xs, paddingBottom: spacing.md, gap: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  // The cover takes whatever height the text and actions leave, never less than the scene needs.
  cover: {
    flexGrow: 1, minHeight: COVER_MIN, borderRadius: radii.panel - spacing.xs, borderCurve: 'continuous', overflow: 'hidden',
  },
  inner: { gap: spacing.sm, paddingHorizontal: spacing.xs },
  // The moment's title in the brand face (Poppins Bold 24), 16.9:1 on white.
  title: { ...typography.cardHeading, color: light.text },
  stats: { flexDirection: 'row', gap: spacing.xs },
  // The raised buttons' violet and green faces on their own lips (white on violet 5.30:1, on green 4.70:1),
  // 4 deep like the buttons, 16 corners (24 less 8).
  statLip: { flex: 1, minWidth: 0, paddingBottom: dp(4), borderRadius: radii.md, borderCurve: 'continuous' },
  stat: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, padding: spacing.sm,
    borderRadius: radii.md, borderCurve: 'continuous',
  },
  // The coins lifted by the 3D objects' optical offset so they share the two lines' centre.
  statIcon: { flexShrink: 0, transform: [{ translateY: -STAT_ICON * OBJECT3D_OPTICAL_LIFT }] },
  statCopy: { flex: 1, minWidth: 0, gap: dp(2) },
  // Profile's stat roles: the gamified Poppins face for a game's stat row.
  statLabel: typography.statLabel,
  statValue: typography.statValue,
  // The join card's code field, mirrored: the field grey (white boxes stand off it), 16 corners, 12 in.
  codeField: {
    gap: spacing.xs, padding: spacing.sm,
    backgroundColor: colors.surfaceElevated, borderRadius: radii.md, borderCurve: 'continuous',
  },
  codeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  // 6.26:1 on the field.
  codeLabel: { ...typography.fieldLabel, color: colors.textSecondary },
  expiry: { ...interfaceType.figureFootnote, color: colors.textSecondary, textAlign: 'center' },
  note: { ...interfaceType.caption, color: colors.textSecondary },
  error: { ...interfaceType.caption, color: colors.negative },
  actions: { gap: spacing.xs, paddingHorizontal: spacing.xs },
  pair: { flexDirection: 'row', gap: spacing.xs },
  half: { flex: 1 },
});
