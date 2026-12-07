import { useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { colors, spacing, typography } from '@/theme/tokens';

/** A label and its figure; `null` while the figure is still being worked out (a placeholder holds it). */
export type ConfirmRow = { readonly label: string; readonly value: string | null; readonly stacked?: true };
export type ConfirmQuestion = {
  readonly title: string;
  readonly rows: readonly ConfirmRow[];
  /** The action's label, or the reason it cannot go (shown greyed). */
  readonly confirm: { readonly label: string; readonly enabled: boolean };
  /** The action is getting ready (a quote on its way): it shows the loader in its place. */
  readonly busy?: boolean;
  /** `negative` for an action that undoes something, such as closing a position. */
  readonly tone?: 'accent' | 'negative';
};
type Open = ConfirmQuestion & { readonly answer: (approved: boolean) => void };

// One question at a time across the app: a tiny store the root host subscribes to.
let pending: Open | null = null;
const listeners = new Set<() => void>();
const publish = (next: Open | null) => {
  pending = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => pending;

/**
 * Opens a confirmation at once and returns its answer, plus a way to fill it in as figures arrive: a
 * question can be asked before the quote behind it lands (rows show placeholders, the action its
 * loader) so the reader never waits for the dialog. Cancelled (false) if the signal aborts.
 */
export function openConfirm(question: ConfirmQuestion, signal: AbortSignal): {
  readonly answer: Promise<boolean>;
  readonly update: (patch: Partial<ConfirmQuestion>) => void;
  /** Takes the question away unanswered (the work behind it ended); a no-op once answered. */
  readonly dismiss: () => void;
} {
  if (signal.aborted) return { answer: Promise.resolve(false), update: () => undefined, dismiss: () => undefined };
  pending?.answer(false);
  let settled = false;
  let resolve: (approved: boolean) => void = () => undefined;
  const answerPromise = new Promise<boolean>((done) => {
    resolve = done;
  });
  const answer = (approved: boolean) => {
    if (settled) return;
    settled = true;
    signal.removeEventListener('abort', cancel);
    if (pending?.answer === answer) publish(null);
    resolve(approved && !signal.aborted);
  };
  const cancel = () => answer(false);
  signal.addEventListener('abort', cancel, { once: true });
  publish({ ...question, answer });
  return {
    answer: answerPromise,
    dismiss: cancel,
    update: (patch) => {
      if (settled || pending?.answer !== answer) return;
      publish({ ...pending, ...patch, answer });
    },
  };
}

/** A confirmation whose figures are already known. */
export function askConfirm(question: ConfirmQuestion, signal: AbortSignal): Promise<boolean> {
  return openConfirm(question, signal).answer;
}

/**
 * The one confirmation host, mounted at the root: a short title, a few label and figure rows, Back
 * and the action, in the app's dialog (it grows in and out on the UI thread). It keeps its last
 * question through the exit so it never blanks while it leaves.
 */
export function ConfirmQuestionHost() {
  const question = useSyncExternalStore(subscribe, read, read);
  const shown = useRetainedValue(question);
  if (shown === null) return null;
  return (
    <ConfirmDialog
      actions="row"
      cancelLabel="Back"
      confirmDisabled={!shown.confirm.enabled && shown.busy !== true}
      confirmLabel={shown.confirm.label}
      confirmLoading={shown.busy === true}
      onCancel={() => question?.answer(false)}
      onConfirm={() => question?.answer(true)}
      title={shown.title}
      tone={shown.tone ?? 'accent'}
      visible={question !== null}
    >
      <ScrollView contentContainerStyle={styles.rows} style={styles.scroll}>
        {shown.rows.map((row) => (
          <View accessibilityLabel={`${row.label}, ${row.value ?? 'loading'}`} accessible key={row.label}
            style={[styles.row, row.stacked && styles.stacked]}>
            <Text style={styles.label}>{row.label}</Text>
            {row.value === null ? (
              <SkeletonText align="right" metrics={typography.optionTitle} width={88} />
            ) : (
              <Text selectable style={[styles.value, row.stacked && styles.stackedValue]}>{row.value}</Text>
            )}
          </View>
        ))}
      </ScrollView>
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  rows: { gap: spacing.xs },
  row: { minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.xxs },
  // 5.9:1 on white.
  label: { ...typography.label, flexShrink: 1, color: colors.textSecondary },
  // 16.9:1 on white, tabular.
  value: { ...typography.optionTitle, flexShrink: 1, minWidth: 0, color: colors.textPrimary, fontVariant: ['tabular-nums'], textAlign: 'right' },
  stackedValue: { textAlign: 'left' },
});
