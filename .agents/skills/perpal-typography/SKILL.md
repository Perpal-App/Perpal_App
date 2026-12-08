---
name: perpal-typography
description: Set, style, and review text and lettering in Perpal's Expo and React Native UI, including the type scale, hierarchy, spacing, line height, case, numerals, text colour, and the wordmark or any logotype. Use for changes that add or restyle text, choose or add a font, or create or edit brand lettering.
---
# Perpal typography
Type carries the interface. Good typography is mostly restraint: one family, a few sizes, two or three weights, honest spacing, and hierarchy that reads before anyone looks at colour. When a change makes text louder, rounder, bigger, or more decorated, check that it makes the screen easier to read; if not, take it back out.

## Start from the system
1. Read `src/theme/fonts.ts` (faces and the type scale) and `src/theme/interfaceType.ts`. UI text uses the semantic styles in `typography` (wordmark, display, title, heading, body, bodyCompact, label, caption, rowLabel, action, keypad, eyebrow). Do not set `fontSize`, `lineHeight`, or `fontFamily` ad hoc in a component.
2. Fonts are embedded at build time (`app.config.ts`, `APP_FONTS`). The brand face is Poppins (`fonts`), used for headlines, buttons, fields on brand surfaces, toasts, and gamified moments. Interface text and financial data use the system face (`interfaceType`). The wordmark is outlined Figtree Bold (OFL) and needs no font file: a short lowercase name in a clean geometric sans at a bold, not heavy, weight, tracked slightly tight, flat, with no outline or shadow, the way Duolingo, Coinbase, and Slice set theirs. On colour it takes a white with a little of the surface mixed in (`launchWordmark`), never pure white. Styles pick a face by name (`fonts.semiBold`) and never set `fontWeight`, so Android cannot synthesise a fake bold.
3. Name the role of each piece of text (screen title, section heading, body, label, helper, value, caption) and use that role's style. If no style fits, add one to the scale rather than to a screen.

## Hierarchy
- Build hierarchy with size, weight, and colour together, in that order of strength, and use as few steps as the content needs. Usually that means one title, one body style, and one secondary style per screen.
- Use at most three weights on a screen (for Perpal's brand face: Regular, SemiBold, Bold). Medium is for small labels that need a little more presence than Regular.
- Secondary information gets a secondary colour (`light.textSecondary` or `colors.textSecondary`), not a smaller size than the scale allows. Keep body text at 14 or larger and captions at 12 or larger; Apple sets 11 as the floor.
- Do not emphasise with several tools at once: bold, colour, caps, and size on the same words is shouting.

## Spacing, line height, and measure
- Body line height is about 1.4–1.5 times the size; headings tighten toward 1.2–1.3 because large type needs less leading. Check that ascenders, descenders, and accents are not clipped on Android before tightening a style; bundled faces carry their own vertical metrics.
- Tracking: leave mixed-case text at 0. Tighten large display text slightly (about −1% to −3% of the size). Open all-caps and small labels by about 5–12% (Butterick). Never add positive tracking to mixed-case body or button labels.
- Kerning fixes specific pairs; tracking changes a whole run. A wordmark is kerned by eye, pair by pair.
- Keep reading lines to roughly 45–90 characters. On a phone the column width usually handles this; on wide windows cap the text column instead of letting lines run edge to edge.
- Space between blocks is larger than the space inside them, so related lines group (proximity). A heading sits closer to the text it introduces than to the block above it.

## Case, copy, and numerals
- Use sentence case everywhere: titles, buttons, labels, and body. Emphasis on a button comes from weight (`typography.button`, Poppins Bold), not capitals. The tagline's title case is a brand exception chosen by the product owner.
- Do not set labels in all caps by default. Capitals are reserved for a two- or three-letter badge or tag where the owner asks for them; when used, track them out about 5–12% and apply them with `textTransform` so screen readers still read words.
- Gamified moments (a completed sign-in, a finished lesson, a reached goal) get a short celebratory title and one action labelled with what happens next, as a verb phrase: "Let’s go", "Start saving", "Next lesson". Not "OK", "Continue", or the app's name. One primary action per celebration; no filler subtext under the title.
- No filler subtext. Add a subtitle, description, or helper line only when it tells the reader something the title, the control, or the screen does not already say: a requirement, a consequence, a next step, or data. A line that restates the title ("You're in" over "You're logged in") or describes the obvious is removed. When you find one in existing UI, delete it as part of the change and say so.
- Toasts are one line: at most `TOAST_MESSAGE_LIMIT` (30) characters, which fits 230pt of Poppins SemiBold 14 on a 320pt window. Say only what happened and the next step ("Address copied.", "Not enough SOL for the fee."). Details such as fees, reserves, net amounts, and limits go in the panel's own UI, not a toast; a filled-in field is its own feedback, so Max raises no toast. Pass failures through `toastReason(cause, fallback)` so a long diagnostic message falls back to a short line, and write user-facing error messages in protocol code to the same limit.
- Write short. A tagline or subtitle fits one line at default size on a 320-point window (see `perpal-mobile-layout`); fit comes from shorter copy, not smaller type.
- Use tabular numerals for figures that update or align in columns (prices, balances, order books) so digits do not jitter; see `interfaceType`. Keep units and signs visually attached to their numbers.
- Use real typographic characters: curly quotes and apostrophes (’), the en dash for ranges, the minus sign (−) for negative values where the font has it, and the ellipsis character.

## Accessibility
- Let text scale with the system setting, up to `FONT_SCALE_CAP` (130%), which the type scale applies for every text. Do not set `allowFontScaling={false}` or `numberOfLines` to make required text fit. Layouts wrap and grow instead. A per-element cap is `maxFontSizeMultiplier={textCap(x)}`, never a raw number.
- Sizes in the scale are designed at the reference phone and drawn at the device's density (`src/theme/density.ts`, see `perpal-mobile-layout`). Never set a size outside the scale; if one is unavoidable, it is `sp(n)`.
- Never use `adjustsFontSizeToFit` or `minimumFontScale`: under the New Architecture they shrink text to an unreadable floor on both platforms. A line that must stay on one line and may shrink a little uses `FitText` (at most to 80%).
- Text contrast is 4.5:1, or 3:1 for text at about 18.66 bold or 24 regular and larger (see `perpal-color-design`). Logotypes are exempt but should still read clearly.
- Give headings `accessibilityRole="header"` and a logotype a single text label ("Perpal") so screen readers announce it once.

## Wordmarks and lettering
- Start a logotype from a well-drawn typeface and customise from there; drawing letters from geometric primitives skips the optical corrections that make type look right. Set the name in several candidate faces first.
- A good typeface already contains the corrections that matter: strokes thin where a bowl meets a stem, round letters overshoot the x-height and baseline, horizontals are a little thinner than verticals. Monoline strokes with round caps on every end, perfect circles, and joins at full weight look swollen and soft ("melted"). Do not build lettering that way.
- Use one weight below the heaviest available. A Black weight closes counters at small sizes; ExtraBold or Bold keeps the eye of the e and the bowls of p and a open.
- Space optically: even the white space between letters rather than the measured distance. Tighten pairs with open shoulders or diagonals (r, y, v) and check the whole word at the size it ships.
- Customise little, and only where it earns recognition (one letter, one terminal, or the spacing). If a detail draws attention to itself, it is too much.
- Ship a logotype as outlines (an SVG path), not as live text in a bundled font. Record the source typeface, weight, licence, and spacing in the component. Check the licence allows logos; the SIL Open Font License does.
- Render the wordmark at its real size on the real background and check it before committing. Lettering cannot be verified by TypeScript.

## Review checklist
| Check | Pass when |
| --- | --- |
| Scale | Every text style comes from `typography`; no ad hoc sizes. |
| Hierarchy | One clear title, a body style, and a secondary style; at most three weights. |
| Leading | Body near 1.4–1.5; headings tighter; nothing clipped on Android. |
| Tracking | Mixed case at 0; large display slightly negative; caps opened. |
| Case and copy | Sentence case unless brand voice says otherwise; one-line supporting copy. |
| Numerals | Changing or aligned figures use tabular numerals. |
| Scaling | Text grows with the system setting (to the cap) and wraps without clipping; no `adjustsFontSizeToFit`. |
| Density | Sizes come from the scale (or `sp`), so a 360dp phone keeps the reference phone's proportions. |
| Lettering | Built from a typeface, outlined, optically spaced, minimally customised, licence recorded. |

Follow the verification limits in `AGENTS.md`. Report what was checked by eye at real size and what still needs a device.

Read [Typography sources](references/evidence.md) when evaluating a type change or extending the standard.
