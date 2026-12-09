import { Image } from 'expo-image';
import { Children, Fragment, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { Skeleton } from '@/components/feedback/Skeleton';
import { BalloonFigure } from '@/components/ui/BalloonFigure';
import { FitText } from '@/components/ui/FitText';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const ICON = dp(24);

export type PillTone = 'good' | 'bad' | 'warn' | 'neutral';

/** A titled white card of rows, a hairline between each, the way iOS groups its settings. */
export function DetailGroup({ children, title }: { readonly children: ReactNode; readonly title: string }) {
  const rows = Children.toArray(children);
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.groupTitle}>{title}</Text>
      <View style={styles.groupCard}>
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index === 0 ? null : <View style={styles.divider} />}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * One fact: its 3D mark, its name, and its value at the right as a figure or, for a yes-or-no check, a
 * coloured pill. An optional note runs under the name in the quiet caption.
 */
export function DetailRow({ icon, label, note, pill, value }: {
  readonly icon: Icon3DName;
  readonly label: string;
  readonly note?: string | undefined;
  /** A tone for the value: it is drawn as a pill in that tone's tint and ink. */
  readonly pill?: PillTone | undefined;
  readonly value: string;
}) {
  return (
    <View accessibilityLabel={[label, value, note].filter(Boolean).join(', ')} accessible style={styles.row}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon3D name={icon} size={ICON} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.label}>{label}</Text>
        {note === undefined ? null : <Text style={styles.note}>{note}</Text>}
      </View>
      {pill === undefined ? (
        <FitText containerStyle={styles.valueBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.value, styles.figureEnd]}>{value}</FitText>
      ) : (
        <View style={[styles.pill, { backgroundColor: PILL[pill].fill }]}>
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={[styles.pillText, { color: PILL[pill].ink }]}>{value}</Text>
        </View>
      )}
    </View>
  );
}

/**
 * One pool: its DEX in bold over the pair, and its liquidity at the right over its 24h volume. The deepest
 * pool carries a small `Deepest` tag.
 */
export function PoolRow({ deepest, dex, dexImageUrl, liquidity, pair, volume }: {
  readonly deepest: boolean;
  readonly dex: string;
  readonly dexImageUrl: string | null;
  readonly liquidity: string;
  readonly pair: string | null;
  readonly volume: string | null;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <View accessibilityLabel={[dex, pair, `liquidity ${liquidity}`, volume === null ? null : `24 hour volume ${volume}`].filter(Boolean).join(', ')} accessible style={styles.row}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {dexImageUrl === null || dexImageUrl === failedUrl ? <Icon3D name="drops" size={ICON} /> : (
          <Image
            cachePolicy="memory-disk"
            contentFit="contain"
            onError={() => setFailedUrl(dexImageUrl)}
            source={dexImageUrl}
            style={styles.dexImage}
          />
        )}
      </View>
      <View style={styles.rowText}>
        <View style={styles.dexLine}>
          <Text numberOfLines={1} style={styles.dex}>{dex}</Text>
          {deepest ? <View style={styles.tag}><Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={styles.tagText}>Deepest</Text></View> : null}
        </View>
        {pair === null ? null : <Text numberOfLines={1} style={styles.note}>{pair}</Text>}
      </View>
      <View style={styles.figures}>
        <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.value, styles.figureEnd]}>{liquidity}</FitText>
        {volume === null ? null : (
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.note, styles.figureEnd]}>{`Vol ${volume}`}</FitText>
        )}
      </View>
    </View>
  );
}

/**
 * The last hour's trades as a tug of war: buys in green from the left, sells in red from the right, each
 * share's count at its end, and the volumes under it when known. Shares are words too, never colour alone.
 */
export function TradeSplit({ buys, buyVolume, sells, sellVolume }: {
  readonly buys: number | null;
  readonly sells: number | null;
  readonly buyVolume: string | null;
  readonly sellVolume: string | null;
}) {
  const total = (buys ?? 0) + (sells ?? 0);
  const share = buys === null || sells === null || total === 0 ? null : buys / total;
  const hasVolume = buyVolume !== null && sellVolume !== null;
  const spoken = [
    `${buys ?? 'Unknown'} buys and ${sells ?? 'unknown'} sells in the deepest pool over the last hour`,
    hasVolume ? `${buyVolume} bought and ${sellVolume} sold` : null,
  ].filter(Boolean).join('. ');
  return (
    <View accessibilityLabel={spoken} accessible style={styles.split}>
      <View style={styles.splitLine}>
        <Text style={[styles.splitCount, styles.buyInk]}>{buys === null ? '—' : `${buys} buys`}</Text>
        <Text style={[styles.splitCount, styles.sellInk]}>{sells === null ? '—' : `${sells} sells`}</Text>
      </View>
      {share === null ? null : <View style={styles.bar}>
        <View style={[styles.barBuy, { flex: share }]} />
        <View style={[styles.barSell, { flex: 1 - share }]} />
      </View>}
      {hasVolume ? (
        <View style={styles.splitLine}>
          <Text style={styles.splitVolume}>{`${buyVolume} bought`}</Text>
          <Text style={styles.splitVolume}>{`${sellVolume} sold`}</Text>
        </View>
      ) : null}
    </View>
  );
}

export type StatTone = 'violet' | 'sky' | 'green' | 'gold' | 'orange';
export type Stat = { readonly icon: Icon3DName; readonly label: string; readonly value: string; readonly tone: StatTone };

/**
 * A titled white card of key figures: the lead one across the top, large (the price), and the rest two
 * abreast under it, each with its 3D mark, its name in its own colour, and its figure bold under it. The
 * colour names what each figure is at a glance; the figures stay in the primary ink.
 */
export function StatGrid({ lead, stats, title }: {
  readonly lead: {
    readonly label: string;
    readonly value: string;
    readonly note?: string | undefined;
    /** The 24h move in percent, shown beside the figure in its gain or loss colours. */
    readonly change?: number | null | undefined;
  } | null;
  readonly stats: readonly Stat[];
  readonly title: string;
}) {
  const pairs: Stat[][] = [];
  for (let index = 0; index < stats.length; index += 2) pairs.push(stats.slice(index, index + 2));
  return (
    <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.groupTitle}>{title}</Text>
      <View style={styles.statCard}>
        {lead === null ? null : <LeadFigure {...lead} />}
        {pairs.map((pair, line) => (
          <Fragment key={`line-${line}`}>
            {line === 0 && lead === null ? null : <View style={styles.divider} />}
            <View style={styles.statLine}>
              {pair.map((stat) => (
                <View accessibilityLabel={`${stat.label}, ${stat.value}`} accessible key={stat.label} style={styles.statCell}>
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Icon3D name={stat.icon} size={ICON} />
                  </View>
                  <View style={styles.statText}>
                    <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={[styles.statLabel, { color: light.filterTone[stat.tone].ink }]}>{stat.label}</FitText>
                    <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.statValue}>{stat.value}</FitText>
                  </View>
                </View>
              ))}
              {pair.length === 1 ? <View style={styles.statCell} /> : null}
            </View>
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * The lead figure (the price): its name small, then the figure drawn as the app's round, puffed balloon
 * figure (`BalloonFigure`) in green after a rise or red after a fall, with the 24h move beside it on a
 * pill in the same hue, its arrow saying which way. The figure shrinks to fit its line, never wrapping.
 */
function LeadFigure({ change, label, note, value }: {
  readonly change?: number | null | undefined;
  readonly label: string;
  readonly note?: string | undefined;
  readonly value: string;
}) {
  const [room, setRoom] = useState(0);
  const known = change !== undefined && change !== null;
  const up = !known || change >= 0;
  const move = known ? `${up ? '▲' : '▼'} ${Math.abs(change).toFixed(2)}%` : null;
  return (
    <View
      accessibilityLabel={`${label}, ${value}${known ? `, ${up ? 'up' : 'down'} ${Math.abs(change).toFixed(2)}% in 24 hours` : ''}`}
      accessible
      style={styles.lead}
    >
      <View style={styles.leadLabelLine}>
        <Text style={styles.leadLabel}>{label}</Text>
        {note === undefined ? null : <Text style={styles.note}>{note}</Text>}
      </View>
      <View
        onLayout={(event) => {
          const next = Math.floor(event.nativeEvent.layout.width);
          if (next !== room) setRoom(next);
        }}
        style={styles.leadLine}
      >
        <BalloonFigure maxWidth={room > 0 ? room - MOVE_ROOM : undefined} size={LEAD_SIZE} text={value} tone={up ? 'up' : 'down'} />
        {move === null ? null : (
          <View style={[styles.move, { backgroundColor: up ? light.filterTone.green.fill : light.filterTone.red.fill }]}>
            <Text maxFontSizeMultiplier={textCap(1.1)} numberOfLines={1} style={[styles.moveText, { color: up ? light.filterTone.green.ink : light.filterTone.red.ink }]}>{move}</Text>
          </View>
        )}
      </View>
    </View>
  );
}
/** The lead figure's size, and the room kept beside it for the move's pill. */
const LEAD_SIZE = dp(32);
const MOVE_ROOM = dp(104);

/** The shapes of the groups while the first read is on its way, so the facts land where they were held. */
export function DetailsSkeleton() {
  return (
    <View accessibilityLabel="Loading token details" accessibilityRole="progressbar" style={styles.skeleton}>
      {[dp(136), dp(184), dp(120)].map((height) => <Skeleton height={height} key={height} radius={radii.lg} />)}
    </View>
  );
}

/** The pills' tints and inks: green on its tint 4.9:1, red 5.9:1, orange 4.9:1, grey 6.3:1. */
const PILL: Readonly<Record<PillTone, { readonly fill: string; readonly ink: string }>> = {
  good: { fill: light.filterTone.green.fill, ink: light.filterTone.green.ink },
  bad: { fill: light.filterTone.red.fill, ink: light.filterTone.red.ink },
  warn: { fill: light.filterTone.orange.fill, ink: light.filterTone.orange.ink },
  neutral: { fill: colors.surfaceElevated, ink: colors.textSecondary },
};

const styles = StyleSheet.create({
  dexImage: { width: ICON, height: ICON },
  group: { gap: spacing.xs },
  // Poppins SemiBold 15, 16.9:1 on the page, on the card's content edge.
  groupTitle: { ...typography.moodLabel, paddingHorizontal: spacing.xxs, color: colors.textPrimary },
  groupCard: { paddingHorizontal: spacing.md, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  row: { minHeight: dp(52), flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  rowText: { flex: 1, minWidth: 0, gap: dp(2) },
  // Regular 15 in the secondary ink (5.9:1 on white), its note in 12 (5.9:1).
  label: { ...typography.checkLabel, color: colors.textSecondary },
  note: { ...typography.caption, color: colors.textSecondary },
  // Inter SemiBold 15, tabular, 16.9:1 on white.
  value: { ...typography.rowFigure, flexShrink: 0, color: colors.textPrimary },
  // A row's figure at the right: it shrinks to fit (never past 60% of the row) instead of crowding the name.
  valueBox: { flexShrink: 1, maxWidth: '60%', alignSelf: 'center' },
  figureEnd: { textAlign: 'right' },
  dexLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // The DEX in semibold 15, 16.9:1 on white.
  dex: { ...typography.rowLabel, flexShrink: 1, minWidth: 0, color: colors.textPrimary },
  figures: { flexShrink: 1, minWidth: 0, maxWidth: '50%', alignItems: 'flex-end', gap: dp(2) },
  // The deepest pool's tag: violet ink on its tint, 7.0:1.
  tag: { flexShrink: 0, paddingHorizontal: spacing.xs - dp(2), paddingVertical: 1, borderRadius: radii.pill, backgroundColor: light.filterTone.violet.fill },
  tagText: { ...typography.timelineBadge, color: light.filterTone.violet.ink },
  statCard: { paddingHorizontal: spacing.md, borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet },
  // The lead figure: its name in the secondary ink over Inter Bold 26 (16.9:1 on white).
  lead: { gap: dp(2), paddingVertical: spacing.md },
  leadLabelLine: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs },
  leadLabel: { ...typography.checkSection, color: colors.textSecondary },
  leadLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xxs },
  // The move on its hue's tint: green ink 4.9:1, red 5.9:1, its arrow saying which way.
  move: { flexShrink: 0, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, borderRadius: radii.pill },
  moveText: typography.tileChip,
  statLine: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm },
  statCell: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statText: { flex: 1, minWidth: 0, gap: dp(2) },
  // Each figure's name in its tone's ink on white (violet 8.9, sky 6.9, green 5.7, gold 5.5, orange 5.7).
  statLabel: { ...typography.checkSection },
  // Inter Bold 17, tabular, 16.9:1 on white.
  statValue: { ...typography.assetValue, color: colors.textPrimary },
  pill: { flexShrink: 0, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, borderRadius: radii.pill },
  pillText: typography.tileChip,
  split: { gap: spacing.xs, paddingVertical: spacing.md },
  splitLine: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  splitCount: typography.tileChip,
  // Gain and loss inks on white: 5.7:1 and 5.8:1.
  buyInk: { color: light.filterTone.green.ink },
  sellInk: { color: colors.negative },
  splitVolume: { ...typography.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  // An 8-high rope, rounded; 2 between the shares.
  bar: { height: dp(8), flexDirection: 'row', gap: dp(2) },
  barBuy: { borderRadius: radii.pill, backgroundColor: light.button.green.face },
  barSell: { borderRadius: radii.pill, backgroundColor: light.button.red.face },
  skeleton: { gap: spacing.md },
});
