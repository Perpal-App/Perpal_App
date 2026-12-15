import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { showAppToast } from '@/storage/appToast';
import { colors, dp, interfaceType, light, radii, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';

type Paired = Extract<ArenaSeat, { phase: 'paired' }>;

function agreement(seat: Paired): string {
  if (seat.agreed && seat.opponentAgreed) return 'Stake agreed. Paid matches aren’t available yet.';
  if (seat.agreed) return 'Waiting for your opponent to agree.';
  if (seat.opponentAgreed) return 'Your opponent agreed to this stake.';
  return 'Both players need to agree to the same stake.';
}

export function Reservation({ seat, busy, error, onAction, onCounter }: {
  seat: ArenaSeat;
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

  const searching = seat.phase === 'searching';
  const inviting = seat.phase === 'inviting';
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <Icon3D name={searching ? 'search' : inviting ? 'person' : 'crown'} size={dp(32)} />
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
          {searching ? 'Finding an opponent' : inviting ? 'Invite a friend' : 'Opponent found'}
        </Text>
      </View>
      {searching ? (
        <>
          <Text style={styles.value}>{seat.stakes.join(' / ')} USDC</Text>
          <Text style={styles.note}>Keep this screen open to stay in the queue.</Text>
        </>
      ) : inviting ? (
        <>
          <Text style={styles.note}>Proposed stake · {seat.stake} USDC each. The invite lasts five minutes.</Text>
          <Text accessibilityLabel={`Room code ${seat.code.split('').join(' ')}`} selectable style={styles.code}>
            {seat.code}
          </Text>
          <ChunkyButton label="Copy code" onPress={() => void copy(seat.code)} />
          {copyError && <Text accessibilityRole="alert" style={styles.error}>Select the code above to copy it.</Text>}
        </>
      ) : (
        <>
          <View style={styles.facts}>
            <Text style={styles.note}>Proposed stake per player</Text>
            <Text style={styles.value} selectable>{seat.stake} USDC</Text>
            <Text style={styles.pot}>Total pot · {arenaPot(seat.stake)} USDC</Text>
          </View>
          <Text accessibilityLiveRegion="polite" style={styles.note}>{agreement(seat)}</Text>
          {!seat.agreed && (
            <ChunkyButton
              accessibilityHint="Agree to the proposed amount without sending funds"
              label="Agree to stake"
              loading={busy}
              onPress={() => onAction({ action: 'agree', id: seat.id, revision: seat.revision })}
            />
          )}
          {seat.mode === 'private' && (
            <ChunkyButton
              interactionLocked={busy}
              label="Change stake"
              onPress={() => onCounter(seat)}
              variant="grey"
            />
          )}
        </>
      )}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <ChunkyButton
        interactionLocked={busy}
        label={searching ? 'Cancel search' : inviting ? 'Close room' : 'Leave match'}
        onPress={() => onAction({ action: 'leave', id: seat.id })}
        variant="grey"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: light.sheet, padding: spacing.md, gap: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  title: { ...typography.cardTitle, color: light.text, flexShrink: 1 },
  code: { ...typography.amountEntry, textAlign: 'center', color: light.text },
  facts: { gap: spacing.xxs },
  value: { ...interfaceType.figureLarge, color: light.text },
  pot: { ...interfaceType.figureLead, color: light.text },
  note: { ...typography.bodyCompact, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  error: { ...typography.bodyCompact, color: colors.negative },
});
