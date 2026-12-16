import * as Clipboard from 'expo-clipboard';
import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AVATARS, avatarForAddress } from '@/components/brand/catAvatars';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { ARENA_TIERS, arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { showAppToast } from '@/storage/appToast';
import { textCap } from '@/theme/density';
import { colors, interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { FaceOffArt, RoomArt, arenaFace, arenaTier, arenaTone } from './ArenaArt';
import { StakeApproval } from './StakeApproval';

type Paired = Extract<ArenaSeat, { phase: 'paired' }>;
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
export function Reservation({ address, seat, busy, error, now, onAction, onCounter }: {
  address: string | null;
  seat: Exclude<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  error: string | null;
  onAction: (action: ArenaAction) => void;
  onCounter: (seat: Paired) => void;
}) {
  const [copyError, setCopyError] = useState(false);
  const copy = async (code: string) => {
    try {
      if (!await Clipboard.setStringAsync(code)) throw new Error('Copy failed');
      setCopyError(false);
      showAppToast({ outcome: 'success', message: 'Room code copied.' });
    } catch {
      setCopyError(true);
    }
  };
  const you = avatarForAddress(address);
  const opponent = arenaFace(AVATARS.indexOf(you) + 4);
  const leave = (label: string, half = false) => (
    <ChunkyButton
      interactionLocked={busy}
      label={label}
      onPress={() => onAction({ action: 'leave', id: seat.id })}
      size="compact"
      style={half ? styles.half : null}
      variant="grey"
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
      <FaceOffArt left={you} level={single === null ? null : level(single)} right={null} tag="Searching"
        tone={arenaTone(single ?? seat.stakes[0]!)} />
    );
    title = 'Finding an opponent';
    facts = single === null
      ? [['Stake', `${seat.stakes.join(' / ')} USDC`]]
      : [['Stake', `${single} USDC`], ['Prize', `${arenaPot(single)} USDC`]];
    body = <Text style={styles.note}>Keep Arena open to stay in the queue.</Text>;
    actions = leave('Cancel search');
  } else if (seat.phase === 'inviting') {
    cover = <RoomArt friend={null} you={you} />;
    title = 'Invite a friend';
    facts = [['Stake', `${seat.stake} USDC each`], ['Prize', `${arenaPot(seat.stake)} USDC`]];
    body = (
      <>
        <View style={styles.codeField}>
          <Text maxFontSizeMultiplier={textCap(1.15)} style={styles.codeLabel}>Room code</Text>
          <Text accessibilityLabel={`Room code ${seat.code.split('').join(' ')}`} maxFontSizeMultiplier={textCap(1.15)}
            selectable style={styles.code}>
            {seat.code}
          </Text>
        </View>
        <Text style={styles.note}>The invite lasts five minutes.</Text>
        {copyError && <Text accessibilityRole="alert" style={styles.error}>Select the code above to copy it.</Text>}
      </>
    );
    actions = (
      <View style={styles.pair}>
        <ChunkyButton label="Copy code" onPress={() => void copy(seat.code)} size="compact" style={styles.half} />
        {leave('Close room', true)}
      </View>
    );
  } else {
    cover = <FaceOffArt left={you} level={level(seat.stake)} right={opponent} tag="Matched" tone={arenaTone(seat.stake)} />;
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
        <View style={styles.facts}>
          {facts.map(([label, value], index) => (
            <View accessibilityLabel={`${label}, ${value}`} accessible key={label} style={[styles.fact, index > 0 && styles.factRule]}>
              <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.factLabel}>{label}</Text>
              <FitText containerStyle={styles.factValueBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} selectable
                style={styles.factValue}>
                {value}
              </FitText>
            </View>
          ))}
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
  card: {
    backgroundColor: light.sheet, padding: spacing.xs, paddingBottom: spacing.md, gap: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  cover: { borderRadius: radii.panel - spacing.xs, borderCurve: 'continuous', overflow: 'hidden' },
  inner: { gap: spacing.sm, paddingHorizontal: spacing.xs },
  title: { ...typography.cardTitle, color: light.text },
  // A grey panel on the white card (neutral 3), rows 12 in, split label left and figure right.
  facts: {
    paddingHorizontal: spacing.sm, backgroundColor: light.newsChip,
    borderRadius: radii.md, borderCurve: 'continuous',
  },
  fact: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: layout.minTouchTarget },
  factRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: light.separator },
  factLabel: { ...interfaceType.caption, flexShrink: 0, color: colors.textSecondary },
  factValueBox: { flex: 1, minWidth: 0 },
  factValue: { ...interfaceType.figure, color: light.text, textAlign: 'right' },
  codeField: {
    alignItems: 'center', gap: spacing.xxs, paddingVertical: spacing.sm,
    backgroundColor: light.newsChip, borderRadius: radii.md, borderCurve: 'continuous',
  },
  codeLabel: { ...interfaceType.footnote, color: colors.textSecondary },
  code: { ...typography.amountEntry, letterSpacing: 2, color: light.text },
  note: { ...interfaceType.caption, color: colors.textSecondary },
  error: { ...interfaceType.caption, color: colors.negative },
  actions: { gap: spacing.xs, paddingHorizontal: spacing.xs },
  pair: { flexDirection: 'row', gap: spacing.xs },
  half: { flex: 1 },
});
