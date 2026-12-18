import { memo, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { PressableScale } from '@/components/ui/PressableScale';
import { LineIcon } from '@/assets/svg/line/LineIcon';
import { RollingText } from '@/components/motion/RollingText';
import {
  AmountKeypad, applyKeypadKey, CollateralCard, entryAmount, LeverageEditor, PercentPresets,
} from '@/features/trade/arena';
import { decimal, stakeUnits } from '@/integrations/perps-arena/funds';
import {
  LEVERAGE, liquidationMark, type GameView, type Move, type PaperOrder,
} from '@/integrations/perps-arena/game';
import { dp, textCap } from '@/theme/density';
import { colors, interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { showAppToast } from '@/storage/appToast';

import { dollars } from '../markSeries';

export type Editor = 'margin' | 'leverage';
const PENCIL = dp(16);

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

/**
 * A term of the trade: a white key on the field grey with its name over its value. Editable during setup, it
 * carries the line pencil and springs on press; locked, the same key without the pencil, so nothing moves.
 */
function Field({ name, value, onEdit }: { name: string; value: string; onEdit: (() => void) | undefined }) {
  const content = (
    <>
      <View style={styles.fieldCopy}>
        <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.fieldName}>{name}</Text>
        <RollingText style={styles.fieldValue} text={value} />
      </View>
      <View style={styles.pencil}>{onEdit ? <LineIcon color={light.link} name="edit" size={PENCIL} /> : null}</View>
    </>
  );
  if (!onEdit) return <View style={styles.field}>{content}</View>;
  return (
    <PressableScale accessibilityLabel={'Change ' + name + ', ' + value} accessibilityRole="button"
      onPress={onEdit} pressedScale={0.97} style={styles.field}>
      {content}
    </PressableScale>
  );
}

type Chip = { readonly text: string; readonly tone: 'long' | 'short' | 'quiet' };

/** Where your side stands, as one chip on the title line: the side in its key colour once picked. */
function sideChip(game: GameView, preparing: boolean, submitting: Move | undefined): Chip {
  const direction = game.side ?? game.pending ?? submitting;
  if (direction === 'long' || direction === 'short') {
    const name = direction === 'long' ? 'Long' : 'Short';
    return { text: game.side || game.sequence ? name : `${name}…`, tone: direction };
  }
  if (preparing) return { text: 'Setup', tone: 'quiet' };
  return { text: game.entries > 0 ? 'Liquidated' : 'Flat', tone: 'quiet' };
}

/**
 * Your trade, one layout for every phase, so the card never changes height between setup, the pick and the
 * round: the title with the side chip, the margin and leverage keys, then one line of figures (size, and once
 * the side is filled its entry and liquidation). What is happening is said by the chip, not by sentences.
 */
export const ArenaTicket = memo(function ArenaTicket({ game, order, canEdit, preparing, submitting, onEdit }: Props) {
  const { side, entry, exposure } = game;
  const risk = exposure ?? order;
  const size = BigInt(risk.margin) * BigInt(risk.leverage);
  const chip = sideChip(game, preparing, submitting);
  const tone = chip.tone === 'long' ? light.filterKey.green : chip.tone === 'short' ? light.filterKey.red : null;
  const figures = side && entry
    ? `Size ${dollars(String(size))} · Entry ${dollars(entry)} · Liq. ${dollars(liquidationMark(entry, side, risk.leverage))}`
    : `Size ${dollars(String(size))}`;
  return (
    <View style={styles.panel}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.heading}>Your trade</Text>
        <Text accessibilityLiveRegion="polite" maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1}
          style={[styles.chip, tone ? { backgroundColor: tone.fill, color: tone.ink } : styles.chipQuiet]}>
          {chip.text}
        </Text>
      </View>
      <View style={styles.fields}>
        <Field name="Margin" value={dollars(risk.margin)} onEdit={canEdit ? () => onEdit('margin') : undefined} />
        <Field name="Leverage" value={risk.leverage + '×'} onEdit={canEdit ? () => onEdit('leverage') : undefined} />
      </View>
      <Text maxFontSizeMultiplier={textCap(1.2)} numberOfLines={2} style={styles.figures}>{figures}</Text>
    </View>
  );
}, (a, b) => a.game === b.game && a.order === b.order && a.canEdit === b.canEdit && a.preparing === b.preparing &&
  a.submitting === b.submitting && a.onEdit === b.onEdit);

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
          <Text style={styles.heading2}>{title}</Text>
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
  // A white card on the page, 32 corners, 16 in; its keys sit on one grey band 8 in (24 corners less 8).
  panel: { padding: spacing.md, gap: spacing.sm, backgroundColor: light.sheet, borderRadius: radii.panel, borderCurve: 'continuous' },
  editor: { gap: spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: dp(28) },
  heading: { ...typography.cardTitle, flexShrink: 1, color: light.text },
  // The side on its own key colour (green ink 5.4:1, red 5.4:1 on their fills); quiet states on the field grey.
  chip: {
    ...typography.bannerChip, flexShrink: 0, overflow: 'hidden', paddingHorizontal: spacing.sm, paddingVertical: dp(3),
    borderRadius: radii.pill,
  },
  chipQuiet: { backgroundColor: colors.surfaceElevated, color: light.text },
  fields: {
    flexDirection: 'row', gap: spacing.xs, padding: spacing.xs, backgroundColor: colors.surfaceElevated,
    borderRadius: radii.lg, borderCurve: 'continuous',
  },
  // White keys on the grey band (16 corners: the band's 24 less its 8), the value in the brand's round face.
  field: {
    flex: 1, minWidth: 0, minHeight: layout.minTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, backgroundColor: light.sheet,
    borderRadius: radii.md, borderCurve: 'continuous',
  },
  fieldCopy: { flex: 1, minWidth: 0, gap: dp(2) },
  fieldName: { ...typography.statLabel, color: colors.textSecondary },
  fieldValue: { ...typography.tilePrice, color: light.text },
  // Held whether the pencil shows or not, so a locked key keeps the editable one's layout.
  pencil: { width: PENCIL, height: PENCIL },
  figures: { ...interfaceType.figureFootnote, color: light.textSecondary },
  heading2: { ...typography.cardHeading, color: light.text },
  value: { ...interfaceType.figureStrong, color: light.text },
});
