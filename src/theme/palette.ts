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
   * Receive QR: a violet panel holding a white rounded plate. Modules in violet12 (14.1:1 on white)
   * and the three eyes in violet10 (6.6:1), dark enough on white for any scanner. White text on the
   * panel 6.6:1, violet4 secondary text 5.5:1.
   */
  qrPanel: violet[10],
  qrPlate: '#FFFFFF',
  qrInk: violet[12],
  qrEye: violet[10],
  qrOnPanel: '#FFFFFF',
  qrOnPanelMuted: violet[4],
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
  /** Mint is trading activity; sky is dates and time. Both read on the violet stat card. */
  mint: '#5EE0A8',
  mintShade: '#26B97C',
  mintLight: '#DCFFEE',
  sky: '#6CC4FF',
  skyShade: '#2F95E6',
  skyLight: '#E0F4FF',
  /** Dims a light screen behind a sheet. Applied at reduced opacity; neutral12, never pure black. */
  scrim: neutral[12],
  warning: '#A06604',
} as const;
