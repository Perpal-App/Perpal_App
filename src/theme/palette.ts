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
 * The neutral scale carries the same hue at very low chroma, so greys sit in the brand's family
 * instead of reading as cold or muddy next to the violet. Screens use the `light` roles below, not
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
  1: '#FDFDFE',
  2: '#F9F9FC',
  3: '#F2F1F7',
  4: '#EAE9F1',
  5: '#E3E2EA',
  6: '#D9D8E2',
  7: '#CBC9D5',
  8: '#B1AFBD',
  9: '#807E8E',
  10: '#737181',
  11: '#636172',
  12: '#1D1A2A',
} as const;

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
  outline: '#8C899D',
  separator: neutral[5],

  // The primary action: one solid, its pressed fill, and the darker lip it sits on.
  solid: violet[9],
  solidPressed: violet[10],
  solidLip: '#592BAB',
  focus: violet[9],

  // Secondary action: a white face on a neutral lip.
  neutralFace: '#FFFFFF',
  neutralBorder: neutral[6],
  neutralLip: '#D1CFDC',

  // States. Each also needs an icon or text: colour is never the only signal.
  positive: '#00823A',
  negative: '#C2272D',
  negativeSurface: '#FEF1F1',
  negativeBorder: '#F7CFD0',
  /**
   * Layered shadow for a floating solid surface such as a toast: tight and dense under wide and
   * faint, built from neutral12 (#1D1A2A) so it sits in the palette on light and dark screens.
   */
  shadowNear: 'rgba(29, 26, 42, 0.20)',
  shadowFar: 'rgba(29, 26, 42, 0.16)',
  /**
   * Tab bar: a solid white pill, the selected tab as a violet4 chip with violet11 icon and label
   * (5.52:1), resting icons in neutral10 (4.76:1 on white), and the raised violet action button.
   */
  tabBar: '#FFFFFF',
  tabBarBorder: neutral[5],
  tabActiveFill: violet[4],
  tabActiveInk: violet[11],
  tabInk: neutral[10],
  /**
   * Quick action tiles: solid, each its own colour so the actions read apart at a glance, with a
   * white glyph (graphics need 3:1): green 3.30, violet 5.30, orange 3.20. The label beside each
   * tile carries the meaning, so colour is never the only signal.
   */
  tileDeposit: '#16A34A',
  tileSwap: violet[9],
  tileWithdraw: '#EA6A0C',
  /** Dims a light screen behind a sheet. Applied at reduced opacity; neutral12, never pure black. */
  scrim: neutral[12],
  warning: '#A06604',
} as const;
