import { Platform, type TextStyle } from 'react-native';
import { scaleTextRoles } from './density';
// The roles as designed: this scale is scaled once, as a whole, at its export.
import { interfaceTypeBase as interfaceType } from './interfaceType';

/**
 * Bundled Poppins faces. Select the exact PostScript name without a fontWeight
 * override. The Expo font plugin registers the matching Android families.
 */
export const fonts = {
  regular: 'Poppins-Regular',
  medium: 'Poppins-Medium',
  semiBold: 'Poppins-SemiBold',
  bold: 'Poppins-Bold',
} as const;

/**
 * Bundled Inter faces, for figures and the rows that carry them (SIL OFL 1.1,
 * `assets/fonts/inter/OFL.txt`). Inter has true tabular digits and a tall x-height, so balances and
 * amounts stay steady and clear at small sizes where the system sans and Poppins blur together.
 */
export const figureFonts = {
  medium: 'Inter-Medium',
  semiBold: 'Inter-SemiBold',
  bold: 'Inter-Bold',
} as const;

/** Tabular digits for the figure roles, so a changing value keeps its width. */
const FIGURE_DIGITS: TextStyle['fontVariant'] = ['tabular-nums'];

export type FontFace = (typeof fonts)[keyof typeof fonts] | (typeof figureFonts)[keyof typeof figureFonts];

/**
 * Brand display roles and the shared app type scale. See TYPOGRAPHY.md. Sizes are designed at the
 * reference phone width and drawn at this device's density (`scaleTextRoles`, `./density`).
 */
export const typography = scaleTextRoles({
  wordmark: {
    fontFamily: fonts.bold,
    fontSize: 46,
    lineHeight: 69,
    letterSpacing: -1.2,
  },
  display: {
    fontFamily: fonts.bold,
    fontSize: 36,
    lineHeight: 54,
    letterSpacing: -1,
  },
  /**
   * The Arena result's one big word on the stage (`Win`, `Lose`): Poppins Bold 56, drawn as game lettering
   * with a rounded edge and a lip (`GooeyWord`), so the line has room for the edge above and the lip below.
   */
  shout: {
    fontFamily: fonts.bold,
    fontSize: 56,
    lineHeight: 68,
    letterSpacing: -0.5,
  },
  /**
   * A welcome, onboarding, or celebration headline, such as `Get Started` or `You’re in`. Poppins
   * Bold, pulled in slightly as display type is. One per screen.
   */
  welcome: {
    fontFamily: fonts.bold,
    fontSize: 28,
    lineHeight: 38,
    letterSpacing: -0.5,
  },
  /**
   * A raised brand button's label: Poppins Bold in sentence case. Weight carries the emphasis. 18 at the
   * reference phone, a step over iOS's 17 for a full-width primary action, so it holds its weight on the
   * 52 face and never drops below 15 on the narrowest phone.
   */
  button: {
    fontFamily: fonts.bold,
    fontSize: 18,
    lineHeight: 26,
  },
  /** A compact pill's label (ChunkyButton `size="compact"`): a step down, SemiBold. */
  buttonCompact: {
    fontFamily: fonts.semiBold,
    fontSize: 15,
    lineHeight: 20,
  },
  /**
   * Text typed into a field on a brand surface, and its placeholder, which inherits the input's
   * face. No line height: Android sizes the caret box from the font's own metrics, and a forced
   * one clips typed text.
   */
  field: {
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  /** A toast's one sentence: Poppins SemiBold, white on the toast's solid outcome colour. */
  toast: {
    fontFamily: fonts.semiBold,
    fontSize: 14,
    lineHeight: 20,
  },
  /** A short separator word between groups of actions, such as `or`. Lowercase, semibold, small. */
  separatorLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
    lineHeight: 20,
  },
  /**
   * A tab screen's greeting, such as `Good evening` on Home: Poppins SemiBold at heading size.
   * The line height is Poppins' own (about 1.45×), so the text centres on the avatar beside it
   * instead of riding high in a clipped box.
   */
  greeting: {
    fontFamily: fonts.semiBold,
    fontSize: 18,
    lineHeight: 26,
    letterSpacing: -0.1,
  },
  /**
   * A Home banner's headline: Poppins SemiBold 22 on a 28 line, tracked −0.3, the brand's round face for the
   * thing the banner is about.
   */
  bannerTitle: { fontFamily: fonts.semiBold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  /**
   * A market tile's ticker (`BTC`): round and heavy, the system's rounded face on iOS (SF Pro Rounded) and
   * Poppins Bold elsewhere, whose geometric bowls read round.
   */
  tileTicker: Platform.select<TextStyle>({
    ios: { fontFamily: 'ui-rounded', fontSize: 20, lineHeight: 24, fontWeight: '800', letterSpacing: -0.2 },
    default: { fontFamily: fonts.bold, fontSize: 19, lineHeight: 24, letterSpacing: -0.2 },
  }),
  /** A tile's 24h move (`▲ +4.12%`) and the weight of its leverage: Poppins SemiBold 13, tabular. */
  tileChip: { fontFamily: fonts.semiBold, fontSize: 13, lineHeight: 18, fontVariant: FIGURE_DIGITS },
  /** A tile's small line (`40× · Vol $12.4M`): Poppins Medium 12. */
  tileCaption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  /** A tile's price: Poppins SemiBold 17, tabular, so a ticking price keeps its width. */
  tilePrice: { fontFamily: fonts.semiBold, fontSize: 17, lineHeight: 22, fontVariant: FIGURE_DIGITS },
  /** A supporting figure under a tile's price (the Arena ticket's size, entry, liquidation): SemiBold 15, tabular. */
  tileFigure: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 20, fontVariant: FIGURE_DIGITS },
  /** A news card's headline on Home: Poppins SemiBold 17, three lines at most. */
  newsTitle: { fontFamily: fonts.semiBold, fontSize: 17, lineHeight: 24, letterSpacing: -0.1 },
  /** A story's headline in the news list: Poppins SemiBold 15, three lines at most. */
  newsRowTitle: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 21 },
  /** A release's name on the events timeline: Poppins SemiBold 15. */
  timelineTitle: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 21 },
  /** A timeline node's number and the chart's event badges: Poppins Bold 11, tabular. */
  timelineBadge: { fontFamily: fonts.bold, fontSize: 11, lineHeight: 14, fontVariant: FIGURE_DIGITS },
  /** A token key on a news card (`BTC +1.76%`): Poppins SemiBold 12, tabular. */
  newsToken: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 16, fontVariant: FIGURE_DIGITS },
  /** A news card's source and time: Poppins Medium 12. */
  newsMeta: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  /** A text filter pill's label (`Gainers`): Poppins Medium 14. */
  pillLabel: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  /**
   * A Home banner's one supporting line: the system face (SF Pro, Roboto) at medium 15, a second family
   * under the round headline, a touch heavier than body text so it holds on the pastel.
   */
  bannerBody: { ...interfaceType.body, fontSize: 15, lineHeight: 21, fontWeight: '500' },
  /** A Fear & Greed section's name (`Last 30 days`, `History`): Poppins SemiBold 15. */
  moodLabel: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 22 },
  /** Today's band under the gauge (`Extreme fear`): Poppins Bold 20, tracked in a little. */
  moodBand: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 26, letterSpacing: -0.2 },
  /** A band's name on a history row: Poppins SemiBold 14. */
  moodRowBand: { fontFamily: fonts.semiBold, fontSize: 14, lineHeight: 20 },
  /**
   * The reading on Home's Fear & Greed ball: the system's rounded face on iOS (SF Pro Rounded, heavy), and
   * Poppins Bold elsewhere, whose geometric bowls read round. 18, so white on the ball counts as large text.
   */
  moodScore: Platform.select<TextStyle>({
    ios: { fontFamily: 'ui-rounded', fontSize: 19, lineHeight: 22, fontWeight: '800', fontVariant: FIGURE_DIGITS },
    default: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 22, includeFontPadding: false },
  }),
  /** A reading on Fear & Greed's keys and the chart's readout: Poppins SemiBold 15, tabular. */
  moodFigure: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 20, fontVariant: FIGURE_DIGITS },
  /** Fear & Greed's small lines (the update time, the axis, the countdown, the source): Poppins Medium 12. */
  moodCaption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  /** A banner's tags (`Lesson 1`, `Soon`): Poppins SemiBold 12. */
  bannerChip: { fontFamily: fonts.semiBold, fontSize: 12, lineHeight: 16 },
  /** A small progress line under a greeting, such as `Progress: 40%`. Poppins Medium. */
  progressLabel: {
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 18,
  },
  /** The person's name on Profile. Poppins Bold. */
  profileName: {
    fontFamily: fonts.bold,
    fontSize: 22,
    lineHeight: 30,
    letterSpacing: -0.2,
  },
  /** A micro card's label and value on the Profile stat card. */
  /** An amount being typed into a card (Send, Swap): large, bold, tabular, a step under the balance. */
  amountEntry: { ...interfaceType.amountLarge, fontSize: 32, lineHeight: 40, letterSpacing: -0.5 },
  /** A pushed screen's centred title: the market's pair in the top bar. Poppins Bold, a step under a card heading. */
  navTitle: { fontFamily: fonts.bold, fontSize: 20, lineHeight: 28, letterSpacing: -0.2 },
  /**
   * The order ticket's heavier set, in the bundled Poppins weights so they render at their true weight on
   * every device (the system face's 600 drew as regular on Android, which made the ticket look thin):
   * an option's name, the figure beside it, a keypad digit, and a preset chip's label.
   */
  optionTitle: { fontFamily: fonts.semiBold, fontSize: 16, lineHeight: 24 },
  optionValue: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 },
  keypadDigit: { fontFamily: fonts.semiBold, fontSize: 26, lineHeight: 34 },
  chipLabel: { fontFamily: fonts.semiBold, fontSize: 14, lineHeight: 20 },
  /**
   * The notifications panel, in the interface face the way system notifications are set: the event's
   * name in medium, its figure in medium tabular digits, and a brief detail line in regular.
   */
  notificationTitle: { ...interfaceType.body, fontWeight: '500' as const },
  notificationFigure: { ...interfaceType.body, fontWeight: '500' as const, fontVariant: interfaceType.figure.fontVariant },
  notificationDetail: { ...interfaceType.caption },
  /** An activity row's title ("Sent", a swap's pair): Poppins SemiBold, so it holds its weight on every device. */
  activityTitle: { fontFamily: fonts.semiBold, fontSize: 15, lineHeight: 22 },
  /** A raised badge's figure beside a `navTitle`: the leverage. Poppins Bold, sized to sit with it. */
  badgeFigure: { fontFamily: fonts.bold, fontSize: 15, lineHeight: 20 },
  /** An amount in a history row: the brand's round face, semibold, a step up so the figure leads. */
  activityAmount: { fontFamily: fonts.semiBold, fontSize: 17, lineHeight: 24 },
  /** The exact amount heading a history event's details card: the row's face, two steps up. */
  activityAmountLarge: { fontFamily: fonts.semiBold, fontSize: 28, lineHeight: 36, letterSpacing: -0.3 },
  /** The home balance: the interface face's large figure, bold with tabular digits. */
  balance: { ...interfaceType.amountLarge },
  /** A stat card's name under its figure (Profile): Poppins Medium 13, the brand's round face. */
  statLabel: {
    fontFamily: fonts.medium,
    fontSize: 13,
    lineHeight: 18,
    includeFontPadding: false,
  },
  /**
   * A stat card's figure (Profile): Poppins SemiBold 18, the gamified round face the buttons use, so the
   * card reads as a game's stat row rather than a data table. One step over the name, not three, so the
   * widest figure (`Aug 2026`) still sits inside its column. No Android font padding, so it centres.
   */
  statValue: {
    fontFamily: fonts.semiBold,
    fontSize: 18,
    lineHeight: 24,
    includeFontPadding: false,
  },
  /** The large sign-off tagline at the end of a screen. Poppins Bold, tight and heavy. */
  signoff: {
    fontFamily: fonts.bold,
    fontSize: 40,
    lineHeight: 46,
    letterSpacing: -1.2,
  },
  /** A card's title, such as `Receive`. Poppins Bold. */
  /** A floating card's title (Send, Receive): Poppins Bold, one step under a screen title. */
  cardHeading: {
    fontFamily: fonts.bold,
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: -0.4,
  },
  /** The label above a field's value inside a card ("You send", "To"): the interface face, medium. */
  fieldLabel: {
    ...interfaceType.overline,
    fontSize: 13,
    lineHeight: 18,
  },
  cardTitle: {
    fontFamily: fonts.bold,
    fontSize: 20,
    lineHeight: 28,
    letterSpacing: -0.2,
  },
  /** A wallet address shown in full: the platform monospace, so characters can be checked. */
  address: {
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 14,
    lineHeight: 20,
  },
  /** The heading on the receive QR panel. Poppins SemiBold. */
  qrTitle: { fontFamily: fonts.semiBold, fontSize: 16, lineHeight: 24 },
  /** The `Scan me` prompt under the QR. Poppins Bold, opened a little. */
  qrPrompt: { fontFamily: fonts.bold, fontSize: 14, lineHeight: 20, letterSpacing: 0.4 },
  /**
   * The selected tab's name in its chip. Navigation is interface chrome, so it uses the platform's
   * own face (SF Pro on iOS, Roboto on Android) rather than the Poppins brand voice of buttons and
   * menus. Bold (700), not semibold: Android's system Roboto has no 600 and falls back to Regular,
   * which is why the label rendered thin there. 700 exists on both platforms.
   */
  tabLabel: {
    ...interfaceType.controlCompact,
    fontWeight: '700',
    lineHeight: 20,
  },
  /** A quick action's name in the tab bar's menu: large and bold, one or two words. */
  menuAction: {
    fontFamily: fonts.bold,
    fontSize: 20,
    lineHeight: 28,
    letterSpacing: -0.2,
  },
  title: {
    ...interfaceType.largeTitle,
    fontSize: 26,
    lineHeight: 39,
  },
  heading: {
    ...interfaceType.headline,
    fontSize: 18,
    lineHeight: 27,
    letterSpacing: -0.2,
  },
  body: {
    ...interfaceType.body,
    lineHeight: 23,
  },
  bodyCompact: {
    ...interfaceType.body,
    fontSize: 14,
    lineHeight: 21,
  },
  label: {
    ...interfaceType.controlCompact,
    lineHeight: 21,
  },
  caption: {
    ...interfaceType.overline,
    fontSize: 12,
  },
  rowLabel: {
    ...interfaceType.rowTitle,
    fontSize: 15,
    lineHeight: 23,
  },
  action: {
    ...interfaceType.action,
    fontSize: 16,
    lineHeight: 24,
  },
  keypad: {
    ...interfaceType.keypad,
    fontSize: 24,
    lineHeight: 36,
    fontWeight: '500',
  },
  eyebrow: {
    ...interfaceType.headline,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 1,
  },
  /**
   * The balance on its card of dollar notes: a rounded, filled face so the figure reads soft and solid
   * rather than drawn: SF Pro Rounded Heavy on iOS, Poppins Bold elsewhere. Glow, not outline, separates
   * it from the notes (`light.balanceOnNotes`).
   */
  balanceRounded: Platform.select<TextStyle>({
    ios: { fontFamily: 'ui-rounded', fontSize: 42, lineHeight: 50, fontWeight: '800', letterSpacing: -0.6, fontVariant: FIGURE_DIGITS },
    default: { fontFamily: fonts.bold, fontSize: 40, lineHeight: 50, letterSpacing: -0.6 },
  }),
  /**
   * An asset row (Portfolio): the ticker and its dollar value in Inter Bold, the value a step larger so
   * it leads; under them where it is held and the token amount in Inter Medium, a step smaller in the
   * secondary ink. Digits tabular throughout, so a refreshed balance never shifts.
   */
  assetTicker: { fontFamily: figureFonts.bold, fontSize: 16, lineHeight: 22, letterSpacing: -0.1 },
  assetValue: { fontFamily: figureFonts.bold, fontSize: 17, lineHeight: 22, letterSpacing: -0.2, fontVariant: FIGURE_DIGITS },
  assetDetail: { fontFamily: figureFonts.medium, fontSize: 14, lineHeight: 19 },
  assetAmount: { fontFamily: figureFonts.medium, fontSize: 14, lineHeight: 19, fontVariant: FIGURE_DIGITS },
  /**
   * A compact stat (the position card's Entry, Mark and Liq. price): a small label over its figure, the
   * figure in Inter SemiBold so it leads, both left-aligned on one edge.
   */
  /** A confirmation's one figure (`You receive`): Inter Bold 26, tabular. */
  heroFigure: { fontFamily: figureFonts.bold, fontSize: 26, lineHeight: 32, letterSpacing: -0.4, fontVariant: FIGURE_DIGITS },
  /** The total in the middle of the portfolio analysis ring: Inter Bold 36, tabular, pulled in as display type is. */
  analysisTotal: { fontFamily: figureFonts.bold, fontSize: 36, lineHeight: 42, letterSpacing: -1, fontVariant: FIGURE_DIGITS },
  /** A price typed into a field (TP/SL triggers): Inter SemiBold 20, tabular, so digits never shift. */
  priceInput: { fontFamily: figureFonts.semiBold, fontSize: 20, lineHeight: 26, fontVariant: FIGURE_DIGITS },
  /** A figure on a label-and-figure row (a confirmation's Size, Mark price, fees): Inter SemiBold 15. */
  rowFigure: { fontFamily: figureFonts.semiBold, fontSize: 15, lineHeight: 20, fontVariant: FIGURE_DIGITS },
  positionStatLabel: { fontFamily: figureFonts.medium, fontSize: 12, lineHeight: 16 },
  /** The swap check: a section's name over its rows (`Quote`, `About SOL`), the interface face semibold 13. */
  checkSection: { ...interfaceType.overline, fontWeight: '600', includeFontPadding: false },
  /** A swap check row's name: the interface face, regular 15 on a 20 line, to sit beside a `rowFigure`. */
  checkLabel: { ...interfaceType.body, includeFontPadding: false },
  /** The line under a swap check figure (`0.65% better than market`): 13 on 18, tabular. */
  positionStatValue: { fontFamily: figureFonts.semiBold, fontSize: 15, lineHeight: 20, letterSpacing: -0.1, fontVariant: FIGURE_DIGITS },
  /**
   * A one-line note on a coloured card beside a 3D mark (the ticket's warnings): the system face, bold 14 on
   * a 20 line. Bold rather than semibold, which Android's system face can draw as regular. No Android font
   * padding, so the line is centred on the mark instead of riding above it.
   */
  noticeLabel: {
    ...interfaceType.controlCompact,
    lineHeight: 20,
    fontWeight: '700',
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
} as const);
