import { useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { colors, spacing, typography } from '@/theme/tokens';

export type TicketConfirmRow = { readonly label: string; readonly value: string };
type Request = {
  readonly title: string;
  readonly rows: readonly TicketConfirmRow[];
  /** The confirm label, or the reason it cannot be confirmed (shown on the greyed button). */
  readonly confirm: { readonly label: string; readonly enabled: boolean };
  readonly answer: (approved: boolean) => void;
};

// One ticket is open at a time, so one pending question at a time: a tiny store the host subscribes to.
let pending: Request | null = null;
const listeners = new Set<() => void>();
const publish = (next: Request | null) => {
  pending = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => pending;

/**
 * Asks the reader to confirm a step before it is signed, in the app's own dialog, and resolves with the
 * answer. Cancelled (false) if the ticket aborts the request while it is open.
 */
export function askTicketConfirm(
  input: Omit<Request, 'answer'>,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  pending?.answer(false);
  return new Promise((resolve) => {
    let settled = false;
    const answer = (approved: boolean) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', cancel);
      if (pending?.answer === answer) publish(null);
      resolve(approved && !signal.aborted);
    };
    const cancel = () => answer(false);
    signal.addEventListener('abort', cancel, { once: true });
    publish({ ...input, answer });
  });
}

/**
 * The ticket's confirmation: a short title, a few label and figure rows, Back and the action. It grows
 * in and out on the app's dialog morph (on the UI thread), and keeps its last question through the exit
 * so it never blanks while it leaves. Mounted once inside the order ticket.
 */
export function TicketConfirmHost() {
  const request = useSyncExternalStore(subscribe, read, read);
  const shown = useRetainedValue(request);
  if (shown === null) return null;
  return (
    <ConfirmDialog
      actions="row"
      cancelLabel="Back"
      confirmDisabled={!shown.confirm.enabled}
      confirmLabel={shown.confirm.label}
      onCancel={() => request?.answer(false)}
      onConfirm={() => request?.answer(true)}
      title={shown.title}
      visible={request !== null}
    >
      <View style={styles.rows}>
        {shown.rows.map((row) => (
          <View accessibilityLabel={`${row.label}, ${row.value}`} accessible key={row.label} style={styles.row}>
            <Text numberOfLines={1} style={styles.label}>{row.label}</Text>
            <Text numberOfLines={1} selectable style={styles.value}>{row.value}</Text>
          </View>
        ))}
      </View>
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  rows: { gap: spacing.xs },
  row: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  // 5.9:1 on the card.
  label: { ...typography.label, flexShrink: 1, color: colors.textSecondary },
  // 16.8:1, tabular, Poppins SemiBold so the figure holds its weight.
  value: { ...typography.optionTitle, flexShrink: 0, color: colors.textPrimary, fontVariant: ['tabular-nums'] },
});
