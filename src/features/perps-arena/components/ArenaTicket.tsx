import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
import {
  AmountKeypad, applyKeypadKey, CollateralCard, entryAmount, LeverageEditor, PercentPresets,
} from '@/features/trade/arena';
import { decimal, stakeUnits } from '@/integrations/perps-arena/funds';
import {
  ENTRY_LIMIT, LEVERAGE, liquidationMark, type GameView, type Move, type PaperOrder,
} from '@/integrations/perps-arena/game';
import { interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';

import { dollars } from './MarkChart';

export type Editor = 'margin' | 'leverage';

type Settings = {
  game: GameView;
  order: PaperOrder;
};

type Props = Settings & {
  locked: boolean;
  ended: boolean;
  onEdit: (field: Editor) => void;
  onMove: (move: Move) => void;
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

export function ArenaTicket({ game, order, locked, ended, onEdit, onMove }: Props) {
  const { equity, pending, side, entry, entries, exposure } = game;
  const left = ENTRY_LIMIT - entries;
  const editable = !side && !pending && !ended && left > 0 && equity !== '0';
  const risk = side && exposure ? exposure : order;
  const size = BigInt(risk.margin) * BigInt(risk.leverage);
  const over = !side && BigInt(order.margin) > BigInt(equity);
  const blocked = locked || ended || !!pending || equity === '0';
  const status = pending ? 'Queued ' + pending + ' · Waiting for the next mark'
    : ended ? 'Waiting for the final mark'
    : equity === '0' ? 'Paper balance exhausted'
    : side && entry ? (side === 'long' ? 'Long' : 'Short') + ' from ' + dollars(entry) +
      ' · Liq. ' + dollars(liquidationMark(entry, side, risk.leverage))
    : !left ? 'No entries left' : over ? 'Reduce your paper margin' : 'Market · Isolated · No trading fees';
  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <Text style={styles.heading}>Paper trade</Text>
        <Text style={styles.note}>{left} {left === 1 ? 'entry' : 'entries'} left</Text>
      </View>
      <View style={styles.row}>
        <Field name="Margin" value={dollars(risk.margin)} onEdit={editable ? () => onEdit('margin') : undefined} />
        <Field name="Leverage" value={risk.leverage + '×'} onEdit={editable ? () => onEdit('leverage') : undefined} />
      </View>
      <View style={styles.row}>
        <Text style={styles.note}>Size {dollars(String(size))}</Text>
        <Text style={styles.note}>Equity {dollars(equity)}</Text>
      </View>
      <Text accessibilityLiveRegion="polite" style={[styles.note, over && styles.error]}>{status}</Text>
      <View style={styles.row}>
        <ChunkyButton
          label={side ? 'Close' : 'Long'} variant={side ? 'primary' : 'green'} style={styles.half}
          disabled={blocked || (!side && (!left || over))}
          onPress={() => onMove(side ? 'close' : 'long')}
        />
        <ChunkyButton
          label={side ? 'Reverse' : 'Short'} variant={side ? 'grey' : 'red'} style={styles.half}
          disabled={blocked || !left || over}
          accessibilityHint={side ? 'Reopen the opposite side with the same leverage and up to the same margin.'
            : 'Open a short using the selected paper margin and leverage.'}
          onPress={() => onMove(side ? 'reverse' : 'short')}
        />
      </View>
    </View>
  );
}

export function OrderEditor({ game, order, field, visible, clock, onClose, onSave }: Settings & {
  field: Editor;
  visible: boolean;
  clock: string;
  onClose: () => void;
  onSave: (next: PaperOrder) => void;
}) {
  const [entry, setEntry] = useState(decimal(order.margin));
  const [leverage, setLeverage] = useState(order.leverage);
  const [preset, setPreset] = useState<number | null>(null);
  const [replace, setReplace] = useState(true);
  const margin = stakeUnits(entryAmount(entry) || '0');
  const over = margin > BigInt(game.equity);
  const amount = field === 'margin';
  const title = amount ? 'Paper margin' : 'Leverage';
  return (
    <ActionCard visible={visible} accessibilityLabel={title} onClose={onClose}>
      <View style={styles.editor}>
        <View style={styles.row}>
          <Text style={styles.heading}>{title}</Text>
          <Text style={styles.value}>{clock}</Text>
        </View>
        {amount ? (
          <>
            <CollateralCard available={dollars(game.equity)} entry={entry} label="Margin" over={over} rejectSignal={0} />
            <PercentPresets selected={preset} tone="accent" onSelect={percent => {
              setEntry(decimal(String(BigInt(game.equity) * BigInt(percent) / 100n)));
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
        <ChunkyButton label={amount && over ? 'Insufficient equity' : 'Done'}
          disabled={amount && (margin === 0n || over)}
          onPress={() => onSave({ margin: String(margin), leverage })} />
      </View>
    </ActionCard>
  );
}

const styles = StyleSheet.create({
  panel: { padding: spacing.md, gap: spacing.sm, backgroundColor: light.sheet, borderRadius: radii.panel },
  editor: { gap: spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  field: {
    flexGrow: 1, flexBasis: '45%', minHeight: layout.minTouchTarget, justifyContent: 'center',
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, backgroundColor: light.fieldFill, borderRadius: radii.md,
  },
  half: { flex: 1 },
  heading: { ...typography.cardHeading, color: light.text },
  note: { ...interfaceType.figureFootnote, color: light.textSecondary },
  value: { ...interfaceType.figureStrong, color: light.text },
  edit: { color: light.link },
  error: { color: light.negative },
});
