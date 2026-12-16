import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useActionCardLock } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { CardField, RollingAmountInput, cardFieldStyles } from '@/features/portfolio/fields';
import { arenaPot, arenaStake, validArenaCode } from '@/integrations/perps-arena/protocol';
import { showAppToast } from '@/storage/appToast';
import { textCap } from '@/theme/density';
import { colors, interfaceType, layout, spacing } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { CodeBoxes, PasteKey } from './CodeBoxes';

export type RoomTask =
  | { mode: 'create' | 'join' }
  | { mode: 'counter'; id: string; stake: string; revision: number };

/**
 * A private room's card: one field and its action. Joining takes the 8-character code in boxes, with Paste
 * on the field's label line; creating (or proposing a new stake) takes the stake, with the prize it makes
 * under it. What is missing or rejected is said in a toast, so the card holds only its field and action.
 */
export function RoomForm({ task, busy, onSubmit, unit }: {
  task: RoomTask;
  busy: boolean;
  /** `test USDC` on devnet, `paper USDC` on a paper network (`arenaUnit`). */
  unit: string;
  onSubmit: (action: ArenaAction) => void;
}) {
  const [amount, setAmount] = useState(task.mode === 'counter' ? task.stake : '');
  const [code, setCode] = useState('');
  useActionCardLock(busy);
  // What is missing is a toast (one line, on top of the card), not a line in the card.
  const reject = (message: string) => showAppToast({ outcome: 'error', message });

  const submit = () => {
    if (task.mode === 'join') {
      if (!validArenaCode(code)) return reject('Enter all 8 code characters.');
      return onSubmit({ action: 'join', code });
    }
    const stake = arenaStake(amount);
    if (!stake) return reject('Enter at least 1 USDC.');
    if (task.mode === 'counter') {
      if (task.stake === stake) return reject('Enter a different stake.');
      return onSubmit({ action: 'counter', id: task.id, revision: task.revision, stake });
    }
    onSubmit({ action: 'create', stake });
  };
  const enterCode = (next: string) => {
    setCode(next);
  };
  const stake = arenaStake(amount);
  const foot = task.mode === 'counter' ? 'You both agree again.'
    : stake !== null ? `Prize ${arenaPot(stake)} ${unit}` : `Minimum 1 ${unit}`;

  return (
    <>
      {task.mode === 'join' ? (
        <CardField accessory={<PasteKey disabled={busy} onPaste={enterCode} />} label="Room code">
          <CodeBoxes editable={!busy} onChange={enterCode} onSubmit={submit} value={code} />
        </CardField>
      ) : (
        <CardField label="Stake per player">
          <View style={styles.amount}>
            <RollingAmountInput
              accessibilityLabel={`Stake per player in ${unit}`}
              decimals={6}
              editable={!busy}
              onChange={setAmount}
              value={amount}
            />
            <Text maxFontSizeMultiplier={textCap(1.15)} style={styles.unit}>{unit}</Text>
          </View>
          <Text accessibilityLiveRegion="polite" style={cardFieldStyles.hint}>{foot}</Text>
        </CardField>
      )}
      <ChunkyButton
        label={task.mode === 'join' ? 'Join room' : task.mode === 'create' ? 'Create room' : 'Propose stake'}
        loading={busy}
        onPress={submit}
        style={styles.action}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // The figure takes the row; its unit is the field's suffix at the right, a step down in the secondary ink
  // (6.26:1 on the field), centred on the figure's line.
  amount: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: layout.minTouchTarget },
  unit: { ...interfaceType.amountUnit, flexShrink: 0, color: colors.textSecondary },
  // 16 above the card's action, fields 8 apart (perpal-mobile-layout, card forms).
  action: { marginTop: spacing.xs },
});
