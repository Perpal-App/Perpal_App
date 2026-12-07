import { useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { colors, neutral, radii, spacing, typography } from '@/theme/tokens';

/** A label and its figure; `null` while the figure is still being worked out (a placeholder holds it). */
export type ConfirmRow = {
  readonly label: string;
  readonly value: string | null;
  readonly stacked?: true;
  /** Rows sharing a section sit together on their own panel under its name (`Back to wallet`). */
  readonly section?: string;
};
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
      <ScrollView contentContainerStyle={styles.groups} style={styles.scroll}>
        {sections(shown.rows).map((group) => (
          <View key={group.name ?? 'main'} style={styles.group}>
            {group.name === undefined ? null : (
              <Text accessibilityRole="header" style={styles.sectionName}>{group.name}</Text>
            )}
            {/* One grey panel per group, rows split by hairlines: a clean, scannable summary. */}
            <View style={styles.panel}>
              {group.rows.map((row, index) => (
                <View
                  accessibilityLabel={`${row.label}, ${row.value ?? 'loading'}`}
                  accessible
                  key={row.label}
                  style={[styles.row, index > 0 && styles.divided, row.stacked && styles.stacked]}
                >
                  <Text style={styles.label}>{row.label}</Text>
                  {row.value === null ? (
                    <SkeletonText align="right" metrics={typography.rowFigure} width={88} />
                  ) : (
                    <Text selectable style={[styles.value, row.stacked && styles.stackedValue]}>{row.value}</Text>
                  )}
                </View>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </ConfirmDialog>
  );
}

/** The rows in order, grouped by section: the unnamed rows first as the summary, then each named group. */
function sections(rows: readonly ConfirmRow[]): readonly { readonly name: string | undefined; readonly rows: readonly ConfirmRow[] }[] {
  const groups: { name: string | undefined; rows: ConfirmRow[] }[] = [];
  for (const row of rows) {
    const group = groups.find((candidate) => candidate.name === row.section);
    if (group === undefined) groups.push({ name: row.section, rows: [row] });
    else group.rows.push(row);
  }
  return groups;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  groups: { gap: spacing.md },
  group: { gap: spacing.xs },
  // A small group name over its panel: 13 semibold, 7.9:1 on white.
  sectionName: { ...typography.caption, fontSize: 13, color: colors.textSecondary, paddingHorizontal: spacing.xxs },
  // Light grey on the white card (neutral 3), the 16 corner inside the card's 24.
  panel: {
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: neutral[3],
  },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: neutral[6] },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.xxs },
  // 14, 7.0:1 on the panel.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  // Inter SemiBold 15 tabular, 15.2:1 on the panel.
  value: { ...typography.rowFigure, flexShrink: 1, minWidth: 0, color: colors.textPrimary, textAlign: 'right' },
  stackedValue: { textAlign: 'left' },
});
