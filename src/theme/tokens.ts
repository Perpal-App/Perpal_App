import { dp } from './density';

/**
 * Held as constants because the loss and gain hues do double duty: they are the price
 * colours, and they are also the two ends of the sentiment scale below. Naming them once
 * keeps a red on a falling price and a red on an extreme-fear reading the same red.
 */
const NEGATIVE = '#C2272D';
const POSITIVE = '#137738';

/**
 * Semantic colours, light theme. Values come from the scales in `./palette` (neutral and violet at
 * hue 293; the neutrals carry a trace of that hue, OKLCH chroma 0.003–0.010, at the lightness of the
 * flat greys they replaced). Text on `background`/`surface`: textPrimary 16.8:1, textSecondary 5.9:1, textMuted 4.8:1.
 * Price colours are the darker light-theme green and red (positive 4.9:1, negative 5.8:1 on white).
 */
export const colors = {
  /**
   * The page: a bright, neutral off-white with no violet in it, so white reads as white and the brand
   * colour lives only in the things that carry it. The light-mode grouped page iOS sets white cards on.
   * White cards stay distinct on it (1.10:1, iOS's own step) by their edge and their 24+ corners; text
   * holds: textSecondary 7.1:1, textMuted 5.4:1, link 6.0:1, loss 5.2:1. Was #F3F2F8, which read lavender.
   */
  background: '#F4F4F5',
  surface: '#F8F8FA',
  surfaceElevated: '#E6E5EA',
  /**
   * A secondary control's fill on a surface that is already raised — a dialog, a sheet: one step above
   * `surfaceElevated`, so it reads as a raised object beside a lit one rather than as a hole cut in it.
   */
  controlFill: '#E1E0E5',

  backgroundTinted: '#EAEAED',
  surfaceTinted: '#F2F2F5',
  border: '#DCDBE0',
  borderStrong: '#C4C3C9',
  textPrimary: '#1D1C21',
  textSecondary: '#525157',
  textMuted: '#636268',
  accent: '#7F45EC',
  accentPressed: '#7034D8',
  accentSoft: '#6D3DCA',
  /** Splash and first-frame backdrop: the mascot's lavender, matching the system splash. */
  launchBackdrop: '#A78BFA',
  positive: POSITIVE,
  negative: NEGATIVE,
  /**
   * Rim shade for a raised accent control that is a *selection* rather than an action — the active
   * chip in the portfolio's filter row, where a border is what says "this one" from across the row.
   *
   * The matching `longEdge` and `shortEdge` are gone. They rimmed the order buttons one step under
   * each gradient's base on all four sides, and a uniform dark outline is the opposite of dimension:
   * it traces the shape instead of shading it, and light does not arrive from four directions. The
   * order buttons get their edge from a specular along the top and a halo outside — see
   * `ActionButton`.
   */
  accentEdge: '#592BAB',


  /**
   * Depth behind an order-book row, and the two halves of its imbalance bar.
   *
   * Translucent by construction: the number sits on top of the fill, so it has to read
   * as size at a glance and still leave the digits legible. Both are the `positive` and
   * `negative` hues rather than new greens and reds, so a bid in the book is the same
   * green as a rising price two rows above it.
   *
   * The bar carries more alpha than the row because it is a solid block with its own
   * label rather than a wash behind live numbers.
   */
  depthBid: 'rgba(0, 130, 58, 0.12)',
  depthAsk: 'rgba(194, 39, 45, 0.12)',
  depthBidStrong: 'rgba(0, 130, 58, 0.2)',
  depthAskStrong: 'rgba(194, 39, 45, 0.18)',

  /**
   * Fear and Greed bands, extreme fear through extreme greed.
   *
   * The ends are the app's own loss and gain hues rather than new reds and greens, so the
   * scale agrees with every price on the screen and a reader learns one colour language,
   * not two. Only the three middle steps are new, and they interpolate between those ends
   * through amber — the route that keeps every step distinguishable at the height of a
   * meter bar, which a direct red-to-green ramp does not.
   */
  sentimentExtremeFear: NEGATIVE,
  sentimentFear: '#F2935C',
  sentimentNeutral: '#EBCB65',
  sentimentGreed: '#A6CF6A',
  sentimentExtremeGreed: POSITIVE,

  onAccent: '#FFFFFF',
  onLight: '#111116',
  lightAction: '#E6E6E6',
  scrim: '#050509',

  // Onboarding backdrop ramp: black -> indigo -> violet -> off-white bloom.
  backdropTop: '#07060B',
  backdropDeep: '#1B1436',
  backdropViolet: '#4B2FA8',
  bloomMid: '#9B79EE',
  bloomHighlight: '#D3B6F2',
  bloomCore: '#F4ECFA',

  // Hairline strokes for the cropped arcs.
  hairline: '#1D1D1D',

  // Dark circular action that sits on top of the bloom.
  darkAction: '#1D1D1D',

  // Translucent action surfaces.
  glassTextShadow: 'rgba(29, 29, 29, 0.25)',
  /**
   * Edge for glass surfaces. Tinted with the violet ramp rather than plain
   * white, so it defines the rim without drawing a hard outline around it.
   */
  glassEdge: '#D2D2D2',

  /** Floating tab-bar tint, rim, selected pill, and selected glyph. */
  glassTint: 'rgba(248, 248, 248, 0.86)',
  glassRim: '#DCDCDC',
  glassHighlight: '#EBE8FE',
  /** Chip fill on a violet panel. Lighter and denser than `glassHighlight`, which sank into it. */
  /**
   * Contact shadow under a raised control.
   *
   * Near-black rather than a tinted bloom: on a mid-violet card a light halo has nothing to brighten
   * against and washes the fill it is meant to separate. Kept dense because it is thrown tight and
   * close — a wide, soft, offset shadow is what makes a control read as hovering, where a short one
   * directly beneath it reads as seated on the surface.
   */
  raisedHalo: 'rgba(29, 29, 29, 0.16)',
  glassSelected: '#6D3DCA',
} as const;

/**
 * Spacing and radii are designed at the reference phone width and drawn at this device's density
 * (`./density`): on a narrower phone every step shrinks by the same ratio as the type, so a screen keeps
 * its proportions instead of its margins eating a smaller screen.
 */
export const spacing = {
  xxs: dp(4),
  xs: dp(8),
  sm: dp(12),
  md: dp(16),
  lg: dp(20),
  xl: dp(24),
  xxl: dp(32),
  xxxl: dp(40),
  jumbo: dp(56),
} as const;

export const radii = {
  /**
   * Dense chrome: a search field, a column header, anything that frames data.
   * Enough to take the hard point off a corner, not enough to read as a pill —
   * at these heights a larger radius starts to curve the whole edge.
   */
  xs: dp(4),
  sm: dp(10),
  md: dp(16),
  lg: dp(24),
  panel: dp(32),
  pill: 999,
} as const;

/**
 * Font faces and the type scale live in `./fonts` and are re-exported here so
 * `@/theme/tokens` stays the single barrel for design tokens. Import either
 * path; both resolve to the same objects.
 */
export { fonts, typography, type FontFace } from './fonts';
export { interfaceType } from './interfaceType';
export { dp, FONT_SCALE_CAP, sp, textCap, uiScale } from './density';

/**
 * Full-screen onboarding gradients.
 *
 * The base ramp supplies luminosity. The two edge ramps begin at the lower
 * corners and become fully transparent before the centre of the screen; they
 * tint the base without introducing clipped shapes or visible boundaries.
 */
export const gradients = {
  onboardingField: {
    colors: [
      '#050407',
      '#050407',
      '#080612',
      '#120C27',
      '#29175C',
      '#5935B5',
      '#A98BE4',
      '#F5EFFA',
    ],
    locations: [0, 0.38, 0.49, 0.6, 0.71, 0.82, 0.92, 1],
  },
  /**
   * Profile header panel: a violet ramp that stops at a deep violet, so the panel keeps a visible
   * bottom edge for the avatar to straddle. (It once matched the home backdrop, now removed.)
   */
  profilePanel: {
    colors: ['#EBE8FE', '#E2DDFF', '#D7CFFF'],
    locations: [0, 0.55, 1],
  },
  /**
   * Glow rising from the bottom edge of the profile band, laid over the ramp above.
   *
   * A second layer rather than more stops on `profilePanel`, because the two do opposite things:
   * that ramp darkens downward, and this lifts the last third of it back up. Folding both into one
   * set of stops would mean a ramp that reverses on itself, which is impossible to reason about the
   * next time either end needs adjusting.
   *
   * Transparent well past the midpoint so it never touches the top of the band, and built from the
   * accent and its pastel rather than white — a white bloom on a violet surface desaturates as it
   * brightens, and the glow would drift off the palette exactly where it is strongest.
   *
   * It also lights the edge the avatar straddles, which is the reason the disc reads as sitting in
   * the band rather than in front of it.
   */
  profileGlow: {
    colors: [
      'rgba(139, 92, 246, 0)',
      'rgba(139, 92, 246, 0.16)',
      'rgba(167, 139, 250, 0.44)',
    ],
    locations: [0, 0.6, 1],
  },
  onboardingCoolEdge: {
    colors: [
      'rgba(74, 72, 204, 0.62)',
      'rgba(103, 112, 226, 0.22)',
      'rgba(103, 112, 226, 0)',
    ],
    locations: [0, 0.36, 1],
  },
  onboardingWarmEdge: {
    colors: [
      'rgba(195, 92, 226, 0.54)',
      'rgba(218, 145, 239, 0.2)',
      'rgba(218, 145, 239, 0)',
    ],
    locations: [0, 0.36, 1],
  },
  /**
   * Raised neutral surface: a shallow ramp from a lit top edge to a deeper base,
   * in the palette's greys. Reserved for chrome that frames data — a search field,
   * a column header — and deliberately kept off the data itself: run across every
   * row of a table it stops reading as a surface and starts reading as stripes.
   */
  surfaceRaise: {
    colors: ['#F8F8F8', '#F0F0F0'],
    locations: [0, 1],
  },
  /**
   * Order actions: a lit top edge, the deepest tone around three quarters down, then a small lift at
   * the very bottom.
   *
   * That third stop is the whole difference between a surface and a wedge. A ramp that only darkens
   * downward describes a plane tilted away from the light; a real convex surface also catches a little
   * light bouncing off whatever it is sitting on, so its lowest edge is fractionally brighter than the
   * shade above it. Two stops could never say that, which is why these buttons read as flat panels no
   * matter how the rim was drawn — and why the rim was being asked to supply a dimension the fill was
   * not providing.
   *
   * `ActionButton` no longer uses these as ramps — it takes the middle stop as a solid fill and models it
   * with `actionSheen` and `actionShade`, because a gradient whose stop count changes at runtime is one
   * `expo-linear-gradient` can leave drawing nothing. They remain the ramp for controls whose material
   * never changes, such as the market detail header's back button.
   */
  longAction: {
    colors: ['#6BEDA6', '#23BA6E', '#2FC77B'],
    locations: [0, 0.74, 1],
  },
  /**
   * Same construction, and slightly deeper than it was. White on the old `#D64545` base came to
   * 4.38:1, just under the 4.5 normal text needs; at `#CE4242` it is 4.69:1, and the label's own band
   * around the middle of the ramp improves from 3.29 to 3.80.
   */
  shortAction: {
    colors: ['#F08A8A', '#CE4242', '#DA5252'],
    locations: [0, 0.74, 1],
  },
  /**
   * The same material in the accent, for a control that is neither a buy nor a sell — a settings
   * glyph's tile. Built to the order buttons' recipe rather than a flat fill of `accent`, so
   * every raised control in the app catches light the same way.
   */
  accentAction: {
    colors: ['#B49CFC', '#7529EA', '#8438F0'],
    locations: [0, 0.74, 1],
  },


  /**
   * Skeleton sheen. Transparent at both ends so the highlight has no edge, and
   * light enough that it reads as a reflection travelling over the placeholder
   * rather than as a second block of colour.
   */
  shimmer: {
    colors: [
      'rgba(255, 255, 255, 0)',
      'rgba(255, 255, 255, 0.7)',
      'rgba(255, 255, 255, 0)',
    ],
    locations: [0, 0.5, 1],
  },
  /**
   * Translucent CTA glass. The backdrop reads through the surface, and because
   * the tint darkens rather than lightens, the white label keeps its contrast
   * even where the ramp behind the button is at its brightest.
   */
  glassAction: {
    colors: ['rgba(32, 19, 64, 0.42)', 'rgba(12, 7, 26, 0.58)'],
    locations: [0, 1],
  },
  /**
   * Light along the top edge of a card. Far weaker than the glass sheen below, and it has
   * to be: that one sits on a control the size of a thumb, while this crosses a whole card,
   * and the same strength spread over that area stops reading as a lit edge and starts
   * reading as a second background.
   */
  cardSheen: {
    colors: ['rgba(255, 255, 255, 0.07)', 'rgba(255, 255, 255, 0)'],
    locations: [0, 0.55],
  },
  /**
   * The light on a raised action, and the shade under it — laid over a solid fill rather than built
   * into one.
   *
   * These two never change. That is the entire point of them, and it is a bug fix rather than a
   * preference. `expo-linear-gradient`'s Android view takes `colors` and `locations` through separate
   * setters that each rebuild the shader, and its redraw abandons the attempt whenever the two array
   * lengths disagree — so swapping a live gradient between ramps of different lengths, which is what a
   * selected button used to do, leaves the view holding the wrong shader or none. Selecting an option
   * turned it into a flat block of colour with its label gone.
   *
   * With the colour carried by a plain `backgroundColor` and the modelling by these, a tone change
   * touches no native gradient prop at all. What varies per tone is a background colour and an opacity,
   * which are the two most ordinary style props React Native has.
   *
   * Between them they say what a three-stop ramp said: `actionSheen` lights the top third, `actionShade`
   * darkens the belly and then eases off again by the lower edge, which is the bounce light that makes a
   * surface read as convex rather than as a plane tilted away.
   */
  actionSheen: {
    colors: [
      'rgba(255, 255, 255, 0.28)',
      'rgba(255, 255, 255, 0.06)',
      'rgba(255, 255, 255, 0)',
    ],
    locations: [0, 0.34, 0.54],
  },
  actionShade: {
    colors: [
      'rgba(0, 0, 0, 0)',
      'rgba(0, 0, 0, 0.17)',
      'rgba(0, 0, 0, 0.08)',
    ],
    locations: [0.4, 0.82, 1],
  },
  /**
   * Specular highlight along the top of the glass. It fades out well before the
   * midpoint, so it reads as a curved surface catching light rather than as a
   * second fill.
   */
  glassActionSheen: {
    colors: [
      'rgba(255, 255, 255, 0.22)',
      'rgba(255, 255, 255, 0.05)',
      'rgba(255, 255, 255, 0)',
    ],
    locations: [0, 0.4, 1],
  },
  /**
   * Scrim under floating chrome, densest at the screen edge the chrome is anchored to
   * and gone well before the far end of it.
   *
   * Built from `scrim` rather than from black. Both are near enough to black to look
   * identical in isolation, but the app's surfaces carry a violet cast, and a pure-black
   * ramp over them desaturates as it deepens — the darkest part of the fade drifts off
   * the palette exactly where it covers the most area.
   */
  chromeScrim: {
    colors: [
      'rgba(238, 238, 238, 0.92)',
      'rgba(238, 238, 238, 0.6)',
      'rgba(238, 238, 238, 0.2)',
      'rgba(238, 238, 238, 0)',
    ],
    locations: [0, 0.42, 0.68, 0.88],
  },
  /**
   * The page colour (`colors.background`, #F4F4F5) under the status bar, fading out just below it: the
   * feather on the screen's top edge, so content scrolling up softens away instead of meeting a hard line.
   */
  topEdge: {
    colors: ['rgba(244, 244, 245, 0.9)', 'rgba(244, 244, 245, 0.62)', 'rgba(244, 244, 245, 0)'],
    locations: [0, 0.6, 1],
  },
} as const;

export const layout = {
  screenPadding: spacing.xl,
  /**
   * Gutter below `compactWidth`. A dense screen buys column room back from the
   * margin rather than from the type or the data.
   */
  screenPaddingCompact: spacing.sm,
  /**
   * Gutter for the money screens (Portfolio, History): cards and lists run close to the edge so the
   * figures get the width, with every block on the same 16pt line.
   */
  screenPaddingDense: spacing.md,
  /** Width under which a screen switches to the compact gutter: a real window width, never scaled. */
  compactWidth: 360,
  /** A column cap for wide windows, where the density is 1. */
  maxContentWidth: 520,
  /** A physical touch size: never scaled with the density. */
  minTouchTarget: 48,
} as const;

export { motion } from './motion';
export { light, mascotLavender, neutral, violet } from './palette';
