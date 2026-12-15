import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { useActionCardLock } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { CardField, RollingAmountInput, cardFieldStyles } from '@/features/portfolio/fields';
import { arenaStake, validArenaCode } from '@/integrations/perps-arena/protocol';
import { colors, layout, light, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';

export type RoomTask =
  | { mode: 'create' | 'join' }
  | { mode: 'counter'; id: string; stake: string; revision: number };

export function RoomForm({ task, busy, error, onSubmit }: {
  task: RoomTask;
  busy: boolean;
  error: string | null;
  onSubmit: (action: ArenaAction) => void;
}) {
  const [amount, setAmount] = useState(task.mode === 'counter' ? task.stake : '');
  const [code, setCode] = useState('');
  const [issue, setIssue] = useState<string | null>(null);
  useActionCardLock(busy);

  const submit = () => {
    if (task.mode === 'join') {
      if (!validArenaCode(code)) return setIssue('Enter the 8 characters from your invite.');
      return onSubmit({ action: 'join', code });
    }
    const stake = arenaStake(amount);
    if (!stake) return setIssue('Enter at least 1 USDC with up to six decimals.');
    if (task.mode === 'counter') {
      if (task.stake === stake) return setIssue('Enter a different stake.');
      return onSubmit({ action: 'counter', id: task.id, revision: task.revision, stake });
    }
    onSubmit({ action: 'create', stake });
  };

  return (
    <>
      {task.mode === 'join' ? (
        <CardField label="Room code">
          <TextInput
            accessibilityLabel="Room code"
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!busy}
            onChangeText={(next) => {
              setCode(next.replace(/[\s-]/g, '').toUpperCase());
              setIssue(null);
            }}
            onSubmitEditing={submit}
            returnKeyType="go"
            selectionColor={light.selection}
            cursorColor={light.caret}
            style={styles.code}
            value={code}
          />
        </CardField>
      ) : (
        <CardField label="Stake per player (USDC)">
          <View style={styles.amount}>
            <RollingAmountInput
              accessibilityLabel="Stake per player in USDC"
              decimals={6}
              editable={!busy}
              onChange={(next) => { setIssue(null); setAmount(next); }}
              value={amount}
            />
          </View>
          <Text style={cardFieldStyles.hint}>
            {task.mode === 'counter' ? 'Both players will need to agree again.' : 'Minimum 1 USDC'}
          </Text>
        </CardField>
      )}
      <Text style={styles.note}>Both players approve the same stake before any transfer.</Text>
      {issue || error ? <Text accessibilityRole="alert" style={styles.error}>{issue ?? error}</Text> : null}
      <ChunkyButton
        label={task.mode === 'join' ? 'Join room' : task.mode === 'create' ? 'Create room' : 'Propose stake'}
        loading={busy}
        onPress={submit}
      />
    </>
  );
}

const styles = StyleSheet.create({
  code: {
    ...typography.amountEntry, color: light.text, minHeight: layout.minTouchTarget,
    paddingVertical: spacing.xxs, paddingHorizontal: 0,
  },
  amount: { flexDirection: 'row', minHeight: layout.minTouchTarget },
  note: { ...typography.bodyCompact, color: colors.textSecondary },
  error: { ...typography.bodyCompact, color: colors.negative },
});
