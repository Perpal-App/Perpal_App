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

export const neutral = {
  1: '#FDFDFD',
  2: '#F9F9F9',
  3: '#F2F2F2',
  4: '#EAEAEA',
  5: '#E3E3E3',
  6: '#D9D9D9',
  7: '#CACACA',
  8: '#B1B1B1',
  9: '#808080',
  10: '#737373',
  11: '#636363',
  12: '#1D1D1D',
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
   * The disc under a market logo drawn only in light colours (NEAR's white glyph, HYPE's mint), so
   * it can be seen on the light theme: a soft charcoal rather than black (`logoContrast` decides).
   */
  marketLogoPlate: '#3A3A3F',
  /**
   * Portfolio summary as a flat, creamy pastel card, like the solid tiles in health and fintech
   * dashboards: one lavender fill (#DCCDF7), a white strip inside (white at 55%, an 80% white
   * edge), and dark ink. Figures 12.0:1; plum labels 5.6:1 on the card and 6.6:1 on the strip. A faint
   * violet edge keeps it off the page.
   */
  portfolioCard: '#DCCDF7',
  portfolioCardEdge: 'rgba(127, 69, 236, 0.14)',
  portfolioInk: neutral[12],
  portfolioTile: 'rgba(255, 255, 255, 0.55)',
  portfolioTileEdge: 'rgba(255, 255, 255, 0.80)',
  portfolioRule: 'rgba(90, 74, 120, 0.16)',
  portfolioLabel: '#5A4A78',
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
  object3dGreen: { light: '#6EEB9E', base: '#18B25A', deep: '#0E7E3E' },
  object3dSky: { light: '#8ED8FF', base: '#33A3F0', deep: '#1F74C2' },
  object3dOrange: { light: '#FFB36B', base: '#F57C1F', deep: '#BF5608' },
  /**
   * Receive QR: a pale violet panel (violet4) holding a white rounded plate. Modules in violet12
   * (14.1:1 on white) and the three eyes in violet10 (6.6:1), dark enough on white for any scanner.
   * Text on the panel in violet12 (11.78:1), secondary text in violet11 (5.52:1).
   */
  qrPanel: violet[4],
  qrPlate: '#FFFFFF',
  qrInk: violet[12],
  qrEye: violet[10],
  qrOnPanel: violet[12],
  qrOnPanelMuted: violet[11],
  /**
   * Home balance card: a charcoal surface (pure grey, like the neutrals) holding the total. White
   * figure 14.16:1, neutral8 label 6.60:1, the card 12.20:1 against the page. Its actions are white
   * pills on a light grey lip (the face 14.16:1 against the card), labelled in neutral12 (16.86:1).
   * The pending figure is a slightly lighter bar under the white sheen.
   */
  balanceCard: '#2B2B2B',
  balanceLabel: neutral[8],
  balanceSkeleton: '#3D3D3D',
  onSolidFace: '#FFFFFF',
  onSolidLip: '#D1D1D1',
  onSolidInk: neutral[12],
  /**
   * Raised buttons (`ChunkyButton`). Each colour is a face, a deeper step the face shades to at its
   * foot, the lip it sits on, and a soft shadow in the lip's hue. White labels on every face are at
   * least 4.5:1 (violet 5.30, orange 4.73, green 4.82, blue 4.94). Every card and flow action uses
   * violet, the brand; the other tones are for moments outside those flows, never one per task.
   */
  button: {
    violet: { face: '#7F45EC', deep: '#723ED4', lip: '#562FA0', shadow: 'rgba(86, 47, 160, 0.30)', label: '#FFFFFF' },
    orange: { face: '#C84A0C', deep: '#B4430B', lip: '#883208', shadow: 'rgba(136, 50, 8, 0.30)', label: '#FFFFFF' },
    green: { face: '#16833F', deep: '#147639', lip: '#0F592B', shadow: 'rgba(15, 89, 43, 0.30)', label: '#FFFFFF' },
    blue: { face: '#1F6FD1', deep: '#1C64BC', lip: '#154B8E', shadow: 'rgba(21, 75, 142, 0.30)', label: '#FFFFFF' },
    neutral: { face: '#FFFFFF', deep: '#F5F5F5', lip: '#D1D1D1', shadow: 'rgba(29, 29, 29, 0.10)', label: '#1D1D1D' },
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
