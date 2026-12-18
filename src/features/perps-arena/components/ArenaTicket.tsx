import { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
import {
  AmountKeypad, applyKeypadKey, CollateralCard, entryAmount, LeverageEditor, PercentPresets,
} from '@/features/trade/arena';
import { decimal, stakeUnits } from '@/integrations/perps-arena/funds';
import {
  LEVERAGE, liquidationMark, type GameView, type Move, type PaperOrder,
} from '@/integrations/perps-arena/game';
import { interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { showAppToast } from '@/storage/appToast';

import { dollars } from '../markSeries';

export type Editor = 'margin' | 'leverage';

type Settings = {
  game: GameView;
  order: PaperOrder;
};

type Props = Settings & {
  submitting: Move | undefined;
  canEdit: boolean;
  preparing: boolean;
  onEdit: (field: Editor) => void;
};

function Field({ name, value, onEdit }: { name: string; value: string; onEdit: (() => void) | undefined }) {
  const content = (
    <>
      <Text style={styles.note}>{name}</Text>
      <Text style={[styles.value, !!onEdit && styles.edit]}>{value}</Text>
    </>
  );
  if (!onEdit) return <View style={styles.field}>{content}</View>;
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={'Change ' + name + ', ' + value}
      style={styles.field} onPress={onEdit}>
      {content}
    </PressableScale>
  );
}

export function ArenaTicket({ game, order, canEdit, preparing, submitting, onEdit }: Props) {
  const { pending, side, entry, exposure } = game;
  const direction = side ?? pending ?? submitting;
  const label = direction === 'long' ? 'Long' : 'Short';
  if (!preparing && !direction) {
    const liquidated = game.entries > 0;
    const waiting = !game.prices.length && !liquidated;
    return (
      <View style={styles.panel} accessibilityLiveRegion="polite">
        <Text style={styles.heading}>{liquidated ? 'Position liquidated' : waiting ? 'Starting round' : 'No side locked'}</Text>
        <Text style={styles.note}>
          {liquidated ? 'Your PnL is final for this round.' : waiting ? 'Waiting for the first price…' : 'Your PnL stays at $0 this round.'}
        </Text>
      </View>
    );
  }
  const risk = exposure ?? order;
  const size = BigInt(risk.margin) * BigInt(risk.leverage);
  const title = preparing ? 'Paper trade' : side || game.sequence ? label + ' locked' : 'Locking ' + label + '…';
  const status = preparing ? 'Choose your side in the last 5s. It locks for the round.'
    : side && entry ? 'Entry ' + dollars(entry) + ' · Liq. ' + dollars(liquidationMark(entry, side, risk.leverage))
    : pending && game.sequence ? 'Waiting for the first price…' : 'Confirming your pick…';
  return (
    <View style={styles.panel}>
      <Text style={styles.heading} accessibilityLiveRegion="polite">{title}</Text>
      <View style={styles.row}>
        <Field name="Margin" value={dollars(risk.margin)} onEdit={canEdit ? () => onEdit('margin') : undefined} />
        <Field name="Leverage" value={risk.leverage + '×'} onEdit={canEdit ? () => onEdit('leverage') : undefined} />
      </View>
      <View style={styles.row}>
        <Text style={styles.note}>Size {dollars(String(size))}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.note}>{status}</Text>
      </View>
    </View>
  );
}

export const OrderEditor = memo(function OrderEditor({ equity, order, field, visible, clock, countdown, onClose, onSave }: {
  equity: string;
  order: PaperOrder;
  field: Editor;
  visible: boolean;
  countdown: boolean;
  clock: string;
  onClose: () => void;
  onSave: (next: PaperOrder) => void;
}) {
  const [entry, setEntry] = useState(decimal(order.margin));
  const [leverage, setLeverage] = useState(order.leverage);
  const [preset, setPreset] = useState<number | null>(null);
  const [replace, setReplace] = useState(true);
  const margin = stakeUnits(entryAmount(entry) || '0');
  const over = margin > BigInt(equity);
  const amount = field === 'margin';
  const title = amount ? 'Paper margin' : 'Leverage';
  // Never substitute an unsaved draft for the terms confirmed by the server.
  useEffect(() => {
    if (!visible || !countdown) return;
    onClose();
    showAppToast({ outcome: 'info', message: 'Last saved setup kept.' });
  }, [countdown, onClose, visible]);
  return (
    <ActionCard visible={visible && !countdown} accessibilityLabel={title} onClose={onClose}>
      <View style={styles.editor}>
        <View style={styles.row}>
          <Text style={styles.heading}>{title}</Text>
          <Text style={styles.value}>{clock}</Text>
        </View>
        {amount ? (
          <>
            <CollateralCard available={dollars(equity)} entry={entry} label="Margin" over={over} rejectSignal={0} />
            <PercentPresets selected={preset} tone="accent" onSelect={percent => {
              setEntry(decimal(String(BigInt(equity) * BigInt(percent) / 100n)));
              setPreset(percent);
              setReplace(true);
            }} />
            <AmountKeypad onClear={() => { setEntry(''); setPreset(null); }} onKey={key => {
              setEntry(current => applyKeypadKey(replace && key !== 'delete' ? '' : current, key, 6));
              setReplace(false);
              setPreset(null);
            }} />
          </>
        ) : (
          <LeverageEditor
            collateral={decimal(order.margin)} marginMode="isolated" max={LEVERAGE}
            onChange={setLeverage} tone="accent" value={leverage}
          />
        )}
        <ChunkyButton releaseOnUI label={amount && over ? 'Insufficient equity' : 'Done'}
          disabled={amount && (margin === 0n || over)}
          onPress={() => onSave({ margin: String(margin), leverage })} />
      </View>
    </ActionCard>
  );
}, (a, b) => !a.visible && !b.visible || (
  a.visible === b.visible && a.field === b.field && a.equity === b.equity && a.order === b.order &&
  a.clock === b.clock && a.countdown === b.countdown && a.onClose === b.onClose && a.onSave === b.onSave
));

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.sm, backgroundColor: light.sheet, borderRadius: radii.panel },
  editor: { gap: spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  field: {
    flexGrow: 1, flexBasis: '45%', minHeight: layout.minTouchTarget, justifyContent: 'center',
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, backgroundColor: light.fieldFill, borderRadius: radii.md,
  },
  heading: { ...typography.cardHeading, color: light.text },
  note: { ...interfaceType.figureFootnote, color: light.textSecondary },
  value: { ...interfaceType.figureStrong, color: light.text },
  edit: { color: light.link },
});
