/**
 * Perpal's light palette: two 12-step tonal scales and the semantic roles built from them.
 *
 * Generated in OKLCH at the brand hue (293°), so equal steps look equally far apart, which HSL
 * does not do. Each step has one job, following the Radix scale convention:
 *
 *   1–2   app and sheet backgrounds
 *   3–5   component fills: resting, pressed, selected
 *   6–8   borders and separators, from subtle to strong; 8 is also the brightest decorative tint
 *   9–10  solid fills (the primary action) and their pressed state
 *   11    low-contrast text and links (≥ 4.5:1 on steps 1–2)
 *   12    high-contrast text
 *
 * The neutral scale is pure grey (zero chroma): the light theme is a dull white, not a lavender
 * one, and the violet scale carries the brand on top of it. Screens use the `light` roles below, not
 * raw steps, so a role can be retuned in one place. See `.agents/skills/perpal-color-design`.
 *
 * Contrast, measured (WCAG 2.2 relative luminance):
 *   white on violet9 5.30 · white on violet10 6.62 · violet11 on violet2 6.27
 *   neutral11 on neutral1 5.93 · neutral12 on neutral1 16.75 · outline on white 3.40
 *   on the sign-in stage (violet5): brand 4.04 (wordmark, large text: needs 3) · textSecondary 4.60 · text 12.99
 *   positive on white 4.94 · negative on white 5.80 · warning on white 4.78
 */
export const violet = {
  1: '#FDFCFF',
  2: '#F9F8FE',
  3: '#F2F0FE',
  4: '#EBE8FE',
  5: '#E2DDFF',
  6: '#D7CFFF',
  7: '#C8BBFE',
  8: '#B19BFF',
  9: '#7F45EC',
  10: '#7034D8',
  11: '#6D3DCA',
  12: '#321F5C',
} as const;

/**
 * Greys tinted with the brand hue (OKLCH hue 293, chroma 0.002 at the light end rising to 0.010), at
 * the same OKLCH lightness as the flat greys they replace, so every measured contrast holds within a
 * few hundredths. Pure greys read cold and muddy beside the violet; these read as part of it.
 */
export const neutral = {
  1: '#FDFDFE',
  2: '#F9F9FB',
  3: '#F2F2F5',
  4: '#EAEAED',
  5: '#E3E2E7',
  6: '#D9D8DD',
  7: '#CAC9CF',
  8: '#B1B0B6',
  9: '#807F86',
  10: '#737279',
  11: '#636268',
  12: '#1D1C21',
} as const;

/**
 * State-layer opacities (Material 3 interaction states). A hovered, pressed, selected, or dragged
 * fill is the accent at one of these opacities composited over the surface it sits on, stored
 * below as a precomputed opaque role. No decorative border; the label stays at 4.5:1 or more.
 */
export const stateLayerOpacity = { hover: 0.08, pressed: 0.12, selected: 0.12, dragged: 0.16 } as const;

/**
 * The wordmark on the launch splash: white with 12% of the launch lavender mixed in (#F5F1FF), so it
 * sits in the scene as a soft tint rather than a pasted-on white. A logotype (2.4:1 on the backdrop,
 * exempt from text contrast); flat, no shadow.
 */
export const launchWordmark = '#F5F1FF';

/** The mascot's own body colour. Brand artwork, not a UI role: never use it for text or controls. */
export const mascotLavender = '#A78BFA';

/**
 * Light-theme roles. Proportions follow the 60-30-10 habit: neutrals carry most of the screen,
 * tinted violet surfaces a smaller share, and the solid violet is reserved for the one primary
 * action, so it stays the first thing the eye lands on.
 */
export const light = {
  // Surfaces, lowest to highest. Raised surfaces get lighter, never darker.
  canvas: violet[2],
  /** Plain solid surface the sign-in character and brand stand on: a clear but light violet tint. */
  stage: violet[5],
  sheet: '#FFFFFF',
  /** The wordmark and logo on light surfaces: the solid brand step, 5.30:1 on white. */
  brand: violet[9],
  fieldFill: neutral[2],

  // Text.
  text: neutral[12],
  textSecondary: neutral[11],
  /** Placeholder and helper text. Still 4.5:1 on a field, because it carries an instruction. */
  textPlaceholder: neutral[10],
  textOnSolid: '#FFFFFF',
  link: violet[11],

  // Lines. `outline` identifies an input (3:1, WCAG 1.4.11); `separator` only divides.
  outline: '#8A8A8A',
  separator: neutral[5],

  // The primary action: one solid, its pressed fill, and the darker lip it sits on.
  solid: violet[9],
  solidPressed: violet[10],
  solidLip: '#592BAB',
  focus: violet[9],

  // Secondary action: a white face on a neutral lip.
  neutralFace: '#FFFFFF',
  neutralBorder: neutral[6],
  neutralLip: '#D1D1D1',

  // States. Each also needs an icon or text: colour is never the only signal.
  positive: '#00823A',
  negative: '#C2272D',
  negativeSurface: '#FEF1F1',
  negativeBorder: '#F7CFD0',
  /**
   * Layered shadow for a floating solid surface such as a toast: tight and dense under wide and
   * faint, built from neutral12 (#1D1A2A) so it sits in the palette on light and dark screens.
   */
  shadowNear: 'rgba(29, 29, 29, 0.20)',
  shadowFar: 'rgba(29, 29, 29, 0.16)',
  /**
   * Tab bar: an off-white pill with full-colour 3D icons, the selected tab as a state-layer
   * chip (below), and the raised violet action button.
   */
  tabBar: '#F8F8F8',
  tabBarBorder: neutral[5],
  /**
   * State layers on the tab bar (see `stateLayerOpacity`): the accent violet9 composited over the
   * bar (#F8F8F8). Selected and pressed are 12% (#E9E3F7), with no border; the selected label is
   * violet11 at 5.30:1 on it. Hover is 8% (#EEEAF7).
   */
  tabActiveFill: '#E9E3F7',
  tabPressedFill: '#E9E3F7',
  tabActiveInk: violet[11],
  /**
   * Markets screen, on the page (#EEEEEE). One tint for everything chosen or tagged: violet9 at 12%
   * over the page (#E1DAEE) with violet11 ink (4.88:1), shared by the selected filter, the leverage
   * badge, and a pressed row. The 24h move is the only other colour, as text (up 4.86:1, down 5.00:1).
   */
  marketRowPressed: '#E1DAEE',
  /**
   * The CoinGecko data credit ("Powered by CoinGecko" in the swap check): their parrot green for the
   * name, as the user asked. For attribution only; never used for Perpal's own UI.
   */
  coingecko: { parrot: '#8DC63F' },
  /**
   * The market chart (`MarketPriceChart`), drawn straight on the page: the line in the 3D objects'
   * green or red at a step that holds 3:1 on the page (green 3.60:1, red 3.66:1), the area under it
   * the same hue (20%) fading to zero (never to white), faint level rules (neutral6). The live price
   * sits on a pill in the price ink, white on it (green 5.64:1, red 5.80:1). The range switch's
   * thumb is a raised white key on a light grey lip, straight on the page.
   */
  chart: {
    up: '#118F46',
    down: '#E5383B',
    /** The area's top stop, in the line's own hue; it fades to the same hue at zero. */
    fillOpacity: 0.2,
    grid: neutral[6],
    rule: '#C4C3C9',
    pillUp: '#137738',
    pillDown: '#C2272D',
    pillInk: '#FFFFFF',
    dotRing: '#FFFFFF',
    thumb: '#FFFFFF',
    thumbLip: '#D1D1D1',
  },

  /**
   * A chosen filter chip takes its own icon's hue, so a green mark sits on green and a violet one on
   * violet, and violet is not spent on every choice. `fill` is the object's base at 16% over white,
   * `lip` at 40% (the raised edge under it): soft enough to stay a selection, not a block of colour.
   * `ink` is the label: violet 7.02:1, green 4.89:1, orange 4.85:1, red 5.91:1, gold 4.98:1 on the fill.
   */
  /**
   * The chosen filter chip's key, set the way state layers are: the object's hue as a tint over white,
   * here 22% (between the 12–16% state layer, which read as washed out on these chips, and the 40% that
   * shouted), on a lip at 40% for the raised edge, labelled in a deep step of the hue at 4.5:1 or more
   * (violet 6.4, green 5.4, orange 5.6, red 5.4, gold 5.5, sky 5.6). Never solid: the chip's 3D mark is
   * drawn in the same hue and has to stay visible on it.
   */
  filterKey: {
    violet: { fill: '#E2D5FC', lip: '#CAB2FA', ink: '#5420C2' },
    green: { fill: '#CCEEDB', lip: '#A3E0BD', ink: '#0B6A34' },
    orange: { fill: '#FDE2CE', lip: '#FBCBA5', ink: '#94420A' },
    red: { fill: '#F9D3D4', lip: '#F5AFB1', ink: '#A61E22' },
    gold: { fill: '#FFEECE', lip: '#FFD27A', ink: '#8A5300' },
    sky: { fill: '#D2EBFC', lip: '#ADDAF9', ink: '#165C9E' },
  },

  filterTone: {
    violet: { fill: '#EAE0FD', lip: '#CAB2FA', ink: '#5420C2' },
    green: { fill: '#DAF3E5', lip: '#A3E0BD', ink: '#0D763A' },
    orange: { fill: '#FDEADB', lip: '#FBCBA5', ink: '#A84C07' },
    red: { fill: '#FBDFE0', lip: '#F5AFB1', ink: '#A61E22' },
    gold: { fill: '#FFF3DB', lip: '#FFE0A5', ink: '#985B00' },
    // object3dSky at 16% and 40% over white; ink 5.9:1 on the fill.
    sky: { fill: '#DEF0FD', lip: '#ADDAF9', ink: '#165C9E' },
  },
  /**
   * The disc under a market logo drawn only in light colours (NEAR's white glyph, HYPE's mint), so
   * it can be seen on the light theme: a soft charcoal rather than black (`logoContrast` decides).
   */
  marketLogoPlate: '#3A3A3F',
  /** A failed event in History: the loss colour at 10% over white (#F9E9EA), loss ink on it 4.93:1. */
  historyFailedFill: '#F9E9EA',
  /** A pending event in History: warning amber at 12% over white (#F4EDE1), deep amber ink 5.24:1. */
  historyPendingFill: '#F4EDE1',
  historyPendingInk: '#8A5703',
  /** A white chip's pressed state layer: violet9 at 12% over white (#F0E9FD); violet11 on it 5.61:1. */
  chipPressedFill: '#F0E9FD',
  tabInk: neutral[10],
  /**
   * Game icons (perpal-icons): each icon colour is a base, a shade one step deeper for the cel
   * crescent, and a light tint for the highlight. Gold is energy, XP, and rewards.
   */
  gold: '#FFC83D',
  goldShade: '#F59A0C',
  goldLight: '#FFF1BF',
  /**
   * Profile: the band is the brand violet (violet9); the stat card sits on it one step deeper
   * (violet10), with white values (6.62:1) and violet4 labels (5.52:1).
   */
  profileBand: violet[9],
  statCard: violet[10],
  statLabel: violet[4],
  statDivider: 'rgba(255, 255, 255, 0.22)',
  /**
   * The faint sign-off at the bottom of a screen: a large tagline in neutral8 and the wordmark in
   * neutral9. Decorative, deliberately quiet; the same words are given to screen readers.
   */
  signoff: neutral[8],
  signoffBrand: neutral[9],
  /** The faded dot texture behind the sign-off. */
  signoffDot: neutral[8],
  /**
   * 3D object icons (perpal-icons, "3D icons"): `light` and `base` light the face from the upper
   * left, `deep` is the object's side. Decorative; the label beside each carries the meaning.
   */
  object3dInk: { light: '#46464C', base: '#18181B', deep: '#050506' },
  object3dBlue: { light: '#7CC0FF', base: '#2F80ED', deep: '#1A5CB8' },
  object3dRed: { light: '#FF8A80', base: '#E5383B', deep: '#A61E22' },
  object3dViolet: { light: '#B490FF', base: '#7B3FF2', deep: '#5420C2' },
  object3dGold: { light: '#FFE07A', base: '#FFB21F', deep: '#D98200' },
  /** A deeper, more saturated amber for marks that sit on white or a pale tint (the bell), where the light gold washed out. */
  object3dAmber: { light: '#FFC43D', base: '#F28C00', deep: '#A34E00' },
  /**
   * The position card's 3D balloon figure (`BalloonFigure`): the 3D icons' lighting on the profit or loss,
   * a lit face from `light` at the top to `base`, a slightly rounded edge, and a thin `deep` side under
   * it. Mid steps, not the deepest, so the figure reads clean rather than heavy: on its card base 3.9:1
   * (green) and 4.9:1 (red), side 5.2:1 and 6.9:1 (large-text minimum 3:1). The light step is the
   * highlight only.
   */
  balloon: {
    up: { light: '#5ED58F', base: '#159150', deep: '#0F7A42' },
    down: { light: '#F07A7D', base: '#C9353A', deep: '#A3262A' },
  },
  /**
   * Text set straight on the card of dollar notes (the balance): solid white with a tight, dark glow in
   * the card's deep graphite under it, no outline. The glow darkens the notes just around
   * each letter, so the white never blends into a bright note.
   */
  balanceOnNotes: { ink: '#FFFFFF', glow: 'rgba(16, 15, 18, 0.9)', drop: 'rgba(24, 23, 26, 0.55)' },
  /**
   * The balance card's wallpaper of dollar notes (`DollarBrickBand`), laid like a brick wall across the
   * whole card at 80% opacity: a bright money green face on a deeper green side, with pale mint engraving
   * and a white dollar mark in a deep green seal. Decorative. The balance and its label are solid white over a
   * soft graphite glow (`balanceOnNotes`), and the buttons are solid white.
   */
  /**
   * The balance card's shine, over its wall of notes and under its text: a static gloss fading down from
   * the top edge, and a soft band of light that sweeps across now and then. White only, low enough that
   * the text over it keeps its contrast.
   */
  cardShine: {
    gloss: ['rgba(255, 255, 255, 0.18)', 'rgba(255, 255, 255, 0)'] as const,
    sweep: ['rgba(255, 255, 255, 0)', 'rgba(255, 255, 255, 0.2)', 'rgba(255, 255, 255, 0)'] as const,
  },
  dollarNote: { face: '#2BD46F', side: '#15994B', engraving: '#C2F7D6', seal: '#12843F', mark: '#FFFFFF' },
  object3dGreen: { light: '#6EEB9E', base: '#18B25A', deep: '#0E7E3E' },
  object3dSky: { light: '#8ED8FF', base: '#33A3F0', deep: '#1F74C2' },
  object3dOrange: { light: '#FFB36B', base: '#F57C1F', deep: '#BF5608' },
  /**
   * The order book's pages: a pale step of `object3dBlue`, so the blue frame round them reads as the
   * book's edge in the same hue rather than a dark outline over it.
   */
  object3dBookPage: '#CFE5FF',
  /**
   * The leverage slider, as a risk meter: the fill reads green while leverage is low, warms through
   * amber in the middle, and runs green to amber to red at the top, the way a gauge says how hot it is
   * (the 3D object greens, golds and reds). Cross-faded by opacity on the UI thread. The track is one
   * step deeper than the field it sits on, and the step dots are a faint ink that shows on both.
   */
  leverage: {
    cool: ['#2BC56B', '#18B25A'] as const,
    boost: ['#18B25A', '#FFB21F'] as const,
    hot: ['#18B25A', '#FFB21F', '#E5383B'] as const,
    track: '#D3D2DA',
    dot: 'rgba(29, 28, 33, 0.22)',
  },
  /**
   * Receive QR: a grey panel (the tinted neutral4, 1.13:1 against the card) holding a white rounded
   * plate, so violet stays on the code and the Copy action. Modules in violet12 (14.1:1 on white) and
   * the three eyes in violet10 (6.6:1), dark enough on white for any scanner. Text on the panel in
   * neutral12 (14.10:1), secondary text in the secondary ink (6.54:1).
   */
  qrPanel: neutral[4],
  qrPlate: '#FFFFFF',
  qrInk: violet[12],
  qrEye: violet[10],
  qrOnPanel: neutral[12],
  qrOnPanelMuted: '#525157',
  /**
   * The balance card (Portfolio): a raised dark grey slab, lit like the 3D icons. Near-neutral (OKLCH
   * chroma 0.004), not pitch black: the face shades from L 0.37 at the upper left (`balanceCard`)
   * to L 0.32 at the lower right (`balanceCardDeep`), a faint white sheen clears the top, a hairline
   * rim catches the light, and a thin darker lip (`balanceCardLip`, L 0.28) is the dropped side
   * under it. No drop shadow: the card sits on the page rather than floating over what follows it.
   * White figure 10.46:1 at the lightest point, label 5.23:1. White pills on it with a light grey lip.
   */
  balanceCard: '#403F42',
  balanceCardDeep: '#333235',
  balanceCardLip: '#29282B',
  balanceCardRim: 'rgba(255, 255, 255, 0.08)',
  balanceCardSheen: ['rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0)'] as const,
  balanceLabel: '#B7B7BA',
  balanceSkeleton: '#525255',
  onSolidFace: '#FFFFFF',
  onSolidLip: '#D1D1D1',
  onSolidInk: neutral[12],
  /**
   * Raised buttons (`ChunkyButton`). Each colour is a face, a deeper step the face shades to at its
   * foot, the lip it sits on, and a soft shadow in the lip's hue. White labels on every face are at
   * least 4.5:1 (violet 5.30, orange 4.73, green 4.70, blue 4.94). Every card and flow action uses
   * violet, the brand; the other tones are for moments outside those flows, never one per task.
   */
  button: {
    violet: { face: '#7F45EC', deep: '#723ED4', lip: '#562FA0', shadow: 'rgba(86, 47, 160, 0.30)', label: '#FFFFFF' },
    orange: { face: '#C84A0C', deep: '#B4430B', lip: '#883208', shadow: 'rgba(136, 50, 8, 0.30)', label: '#FFFFFF' },
    // A fresher emerald than the forest green it was, at the same lightness: white 4.7:1 on the face.
    green: { face: '#0D8446', deep: '#0B7840', lip: '#085A30', shadow: 'rgba(8, 90, 48, 0.32)', label: '#FFFFFF' },
    /**
     * A secondary action beside a primary one: the brand's pale violet
     * face (violet5) on a violet7 lip, labelled in violet11 (5.05:1). Same raised shape, quieter colour.
     */
    soft: { face: '#E2DDFF', deep: '#D7CFFF', lip: '#C8BBFE', shadow: 'rgba(0, 0, 0, 0)', label: '#6D3DCA' },
    /** A swap that cannot go as entered (not enough balance): white label 5.02:1 on the face, 6.16:1 at its foot. */
    red: { face: '#CF3337', deep: '#B82A2E', lip: '#8E1F22', shadow: 'rgba(142, 31, 34, 0.30)', label: '#FFFFFF' },
    blue: { face: '#1F6FD1', deep: '#1C64BC', lip: '#154B8E', shadow: 'rgba(21, 75, 142, 0.30)', label: '#FFFFFF' },
    neutral: { face: '#FFFFFF', deep: '#F5F5F5', lip: '#D1D1D1', shadow: 'rgba(29, 29, 29, 0.10)', label: '#1D1D1D' },
    /** Solid page grey (#E6E5EA) on a deeper grey lip, for Back or Cancel on a white card: 14.8:1. */
    grey: { face: '#E6E5EA', deep: '#E6E5EA', lip: '#C4C3C9', shadow: 'rgba(0, 0, 0, 0)', label: '#1D1C21' },
    onSolid: { face: '#FFFFFF', deep: '#F2F2F2', lip: '#D1D1D1', shadow: 'rgba(0, 0, 0, 0)', label: neutral[12] },
  },
  /**
   * Text selection and the caret in inputs: the brand violet at 24% (over a field, #CDBFE7, text on it
   * 9.80:1) so a selected address stays readable, and a solid violet caret.
   */
  selection: 'rgba(127, 69, 236, 0.24)',
  /** A card's drag handle: neutral7, quiet on the card surface. Decorative; screen readers get a close action. */
  grabber: neutral[7],
  caret: violet[9],
  /** The light sheen across the top of a raised button face; clear by the label's top. */
  buttonSheen: ['rgba(255, 255, 255, 0.20)', 'rgba(255, 255, 255, 0)'] as const,
  /** Mint is trading activity; sky is dates and time. Both read on the violet stat card. */
  mint: '#5EE0A8',
  mintShade: '#26B97C',
  mintLight: '#DCFFEE',
  sky: '#6CC4FF',
  skyShade: '#2F95E6',
  skyLight: '#E0F4FF',
  /**
   * Dims a light screen behind a menu or card: neutral12, never pure black, at `scrimOpacity`. Every
   * floating layer uses the same opacity, so one handing over to another never dips or doubles.
   */
  scrim: neutral[12],
  scrimOpacity: 0.36,
  warning: '#A06604',
} as const;
