import { useState, useSyncExternalStore } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { SkeletonText } from '@/components/feedback/Skeleton';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { BalloonFigure } from '@/components/ui/BalloonFigure';
import { ConfirmDialog, type DialogOrigin } from '@/components/ui/ConfirmDialog';
import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { FitText } from '@/components/ui/FitText';
import { colors, light, neutral, radii, spacing, typography } from '@/theme/tokens';
import { dp, sp, textCap } from '@/theme/density';

/** A label and its figure; `null` while the figure is still being worked out (a placeholder holds it). */
export type ConfirmRow = {
  readonly label: string;
  readonly value: string | null;
  readonly stacked?: true;
  /** A 3D object before the label; the row then keeps to one line, its figure fitted at the right. */
  readonly icon?: Icon3DName;
  /** Rows sharing a section sit together on their own panel under its name (`Back to wallet`). */
  readonly section?: string;
};
/** Where the money goes: two of the app's accounts, each with its 3D object. */
export type ConfirmRoute = {
  readonly from: { readonly label: string; readonly icon: Icon3DName };
  readonly to: { readonly label: string; readonly icon: Icon3DName };
};
export type ConfirmQuestion = {
  readonly title: string;
  /** Shown first: from one account to the other, with the transfer mark between. */
  readonly route?: ConfirmRoute;
  /**
   * The one figure the question is about (`You receive`), drawn as the trade cards' 3D balloon figure;
   * `null` while it is worked out. `unit` sits beside it (`USDC`); `credit` adds the 3D plus before it, for
   * money arriving.
   */
  readonly hero?: {
    readonly label: string;
    readonly value: string | null;
    readonly unit?: string;
    readonly credit?: boolean;
  };
  /** The control the question was asked from, in window coordinates: the card grows out of it and back. */
  readonly origin?: DialogOrigin;
  /** Why the action is unavailable, in place of its figures. */
  readonly message?: string | undefined;
  /** What the action does, in one short line with its 3D object, above the rows. */
  readonly intro?: { readonly icon: Icon3DName; readonly text: string } | undefined;
  /**
   * There is nothing to act on (no funds to move): the card shows this empty state alone, its 3D object
   * large, and one Close button in place of Back and a dead action.
   */
  readonly empty?: { readonly icon: Icon3DName; readonly title: string; readonly hint?: string } | undefined;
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
  const empty = shown.empty;
  return (
    <ConfirmDialog
      actions="row"
      cancelLabel={empty === undefined ? 'Back' : 'Close'}
      confirmDisabled={!shown.confirm.enabled && shown.busy !== true}
      hideConfirm={empty !== undefined}
      confirmLabel={shown.confirm.label}
      confirmLoading={shown.busy === true}
      onCancel={() => question?.answer(false)}
      onConfirm={() => question?.answer(true)}
      origin={shown.origin ?? null}
      title={shown.title}
      tone={shown.tone ?? 'accent'}
      visible={question !== null}
    >
      {empty !== undefined ? <EmptyState empty={empty} /> : (
      <ScrollView contentContainerStyle={styles.groups} style={styles.scroll}>
        {shown.route === undefined ? null : <Route route={shown.route} />}
        {shown.intro === undefined ? null : (
          <View style={styles.intro}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Icon3D name={shown.intro.icon} size={INTRO_ICON} />
            </View>
            <Text maxFontSizeMultiplier={textCap(1.3)} style={styles.introText}>{shown.intro.text}</Text>
          </View>
        )}
        {shown.message === undefined ? (
          shown.hero === undefined ? null : <HeroFigure hero={shown.hero} />
        ) : (
          <Text accessibilityLiveRegion="polite" style={styles.label}>{shown.message}</Text>
        )}
        {shown.message === undefined && sections(shown.rows).map((group) => (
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
                  {/* With an icon, the row is one line: its object and name at the left, the figure at the
                      right shrinking to fit rather than wrapping. */}
                  {row.icon === undefined ? <Text style={styles.label}>{row.label}</Text> : (
                    <View style={styles.labelLine}>
                      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                        <Icon3D grounded name={row.icon} size={ROW_ICON} />
                      </View>
                      <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.label}>{row.label}</Text>
                    </View>
                  )}
                  {row.value === null ? (
                    <SkeletonText align="right" metrics={typography.rowFigure} width={dp(88)} />
                  ) : row.icon !== undefined && row.stacked !== true ? (
                    <FitText containerStyle={styles.valueBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} selectable style={[styles.value, styles.valueRight]}>
                      {row.value}
                    </FitText>
                  ) : (
                    <Text selectable style={[styles.value, row.stacked && styles.stackedValue]}>{row.value}</Text>
                  )}
                </View>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
      )}
    </ConfirmDialog>
  );
}

/** Nothing to act on: the object, large and centred, a short headline, and what would fill it. */
function EmptyState({ empty }: { readonly empty: NonNullable<ConfirmQuestion['empty']> }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.empty}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={empty.icon} size={EMPTY_ICON} />
      </View>
      <View style={styles.emptyCopy}>
        <Text accessibilityRole="header" maxFontSizeMultiplier={textCap(1.2)} style={styles.emptyTitle}>{empty.title}</Text>
        {empty.hint === undefined ? null : (
          <Text maxFontSizeMultiplier={textCap(1.3)} style={styles.emptyHint}>{empty.hint}</Text>
        )}
      </View>
    </View>
  );
}

/**
 * From one account to the other, straight on the card: each end its 3D object, large, with no plate, its
 * side (`From`, `To`) and its name centred under it; the transfer mark between, centred on the objects.
 * Both ends are the same column shape and start at the same top, so names of any length stay aligned.
 */
function Route({ route }: { readonly route: ConfirmRoute }) {
  const end = (side: 'From' | 'To', account: ConfirmRoute['from']) => (
    <View accessibilityLabel={`${side} ${account.label}`} accessible style={styles.end}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={account.icon} size={ROUTE_ICON} />
      </View>
      <Text style={styles.endSide}>{side}</Text>
      <Text style={styles.endName}>{account.label}</Text>
    </View>
  );
  return (
    <View style={styles.route}>
      {end('From', route.from)}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.via}>
        <Icon3D name="transfer" size={VIA_ICON} />
      </View>
      {end('To', route.to)}
    </View>
  );
}

/**
 * The figure the question is about, centred: its label, then the 3D plus (for money arriving), the balloon
 * figure, and its unit on one line. The line is measured, and a long figure draws its balloon smaller to
 * fit the card (`maxWidth`), so the plus and the unit never fall off its edges on a narrow phone.
 */
function HeroFigure({ hero }: { readonly hero: NonNullable<ConfirmQuestion['hero']> }) {
  const [room, setRoom] = useState(0);
  const [unitWidth, setUnitWidth] = useState(0);
  const fixed = (hero.credit === true ? HERO_ICON + spacing.xs : 0) + (hero.unit === undefined ? 0 : unitWidth + spacing.xs);
  return (
    <View
      accessibilityLabel={`${hero.label}, ${hero.value ?? 'loading'}`}
      accessible
      onLayout={(event) => {
        const next = Math.floor(event.nativeEvent.layout.width);
        if (next !== room) setRoom(next);
      }}
      style={styles.hero}
    >
      <Text style={styles.heroLabel}>{hero.label}</Text>
      {hero.value === null ? (
        <SkeletonText metrics={typography.heroFigure} width={dp(160)} />
      ) : (
        <View style={styles.heroLine}>
          {hero.credit === true ? (
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Icon3D name="deposit" size={HERO_ICON} />
            </View>
          ) : null}
          <BalloonFigure maxWidth={room > 0 ? room - fixed : undefined} size={HERO_SIZE} text={hero.value} tone="up" />
          {hero.unit === undefined ? null : (
            <Text
              maxFontSizeMultiplier={textCap(1.15)}
              numberOfLines={1}
              onLayout={(event) => {
                const next = Math.ceil(event.nativeEvent.layout.width);
                if (next !== unitWidth) setUnitWidth(next);
              }}
              style={styles.heroUnit}
            >
              {hero.unit}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
/** The hero's balloon figure and the 3D plus beside a credit. */
const HERO_SIZE = dp(34);
const HERO_ICON = dp(30);
const ROUTE_ICON = dp(56);
const VIA_ICON = dp(28);
const EMPTY_ICON = dp(72);
const ROW_ICON = dp(24);
const INTRO_ICON = dp(40);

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
  // Everything on the 8pt grid: 24 between the card's blocks, 8 or 16 inside them, 4 only between a
  // label and the line it names.
  groups: { gap: spacing.xl },
  // The route: two equal columns from the same top, the mark between them on the objects' centre line.
  route: { flexDirection: 'row', alignItems: 'flex-start' },
  end: { flex: 1, minWidth: 0, alignItems: 'center', gap: spacing.xxs },
  // 12 secondary, 7.9:1 on white, a little room under the object; the name Poppins SemiBold 14, 16.9:1.
  endSide: { ...typography.positionStatLabel, marginTop: spacing.xs, color: colors.textSecondary },
  endName: { ...typography.chipLabel, textAlign: 'center', color: colors.textPrimary },
  via: { width: spacing.xxxl, height: ROUTE_ICON, alignItems: 'center', justifyContent: 'center' },
  // The figure the question is about, centred and large: Inter Bold 26, 16.9:1 on white.
  hero: { alignItems: 'center', gap: spacing.xs },
  heroLabel: { ...typography.positionStatLabel, color: colors.textSecondary },
  heroLine: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  // The unit beside the balloon, in the same green it is lit in, a step down so the number leads.
  heroUnit: { ...typography.assetTicker, flexShrink: 0, color: light.balloon.up.deep },
  group: { gap: spacing.xs },
  // A small group name over its rows: 13 semibold, 7.9:1 on white.
  sectionName: { ...typography.caption, fontSize: sp(13), color: colors.textSecondary },
  // The rows straight on the white card, like the analysis legend: no panel, no box, an even 8pt rhythm.
  panel: { gap: spacing.xs },
  row: {
    minHeight: spacing.xxl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  // A faint rule above every row but the first, the only thing that groups them.
  divided: { paddingTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: neutral[5] },
  stacked: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.xxs },
  // 14, 7.9:1 on white.
  label: { ...typography.bodyCompact, flexShrink: 1, color: colors.textSecondary },
  // Inter SemiBold 15 tabular, 16.9:1 on white.
  value: { ...typography.rowFigure, flexShrink: 1, minWidth: 0, color: colors.textPrimary, textAlign: 'right' },
  stackedValue: { textAlign: 'left' },
  labelLine: { flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  // The figure at the right, up to 55% of the row, shrinking to fit its one line.
  valueBox: { flexShrink: 1, maxWidth: '55%', alignSelf: 'center' },
  valueRight: { textAlign: 'right' },
  // The action's one line with its object, on a pale grey panel (14, primary ink, 16.0:1 on it).
  intro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderCurve: 'continuous',
    backgroundColor: colors.surface,
  },
  introText: { ...typography.bodyCompact, flex: 1, color: colors.textPrimary },
  // The empty state: the object, 16 under it the headline, 4 under that the line; centred, 8 above and below.
  empty: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs },
  emptyCopy: { alignItems: 'center', gap: spacing.xxs },
  // Poppins SemiBold 16, 16.9:1 on white; the line 14, 7.9:1.
  emptyTitle: { ...typography.optionTitle, textAlign: 'center', color: colors.textPrimary },
  emptyHint: { ...typography.bodyCompact, maxWidth: dp(280), textAlign: 'center', color: colors.textSecondary },
});
