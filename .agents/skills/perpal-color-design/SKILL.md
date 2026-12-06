---
name: perpal-color-design
description: Choose, combine, and review colour, tonal scales, gradients, opacity, shapes, and decoration for Perpal's Expo and React Native UI. Use for any change that adds or edits colours, surfaces, borders, button states, gradients, shadows, illustrations, or decorative backgrounds, and for design reviews of those.
---
# Perpal colour and visual design
Colour does one of three jobs on every surface: it separates layers, it says what to act on, or it reports a state. Anything that does none of these is decoration, and decoration stays quiet. Start from the roles in `src/theme/palette.ts`; add a colour only when no role fits, and add it to the scale, not to a screen.

## Start from the system
1. Read `src/theme/palette.ts` and `src/theme/tokens.ts`. Light screens use `light.*` roles. The existing dark screens use `colors.*`. Never mix the two families on one surface.
2. Identify which job each colour on the surface does: layer, action, state, text, or decoration. Name the role before choosing a value.
3. Use the scale steps for their intended job (Radix convention): 1–2 backgrounds, 3–5 component fills and their pressed or selected states, 6–8 borders and separators, 9–10 solid fills, 11 secondary text and links, 12 primary text.

## Building and changing a palette
- Generate scales in OKLCH (or OKLab), not HSL. HSL lightness is not perceptual, so equal HSL steps look uneven and hues of the same "lightness" differ in weight.
- Keep a neutral scale tinted with the brand hue at very low chroma (about 0.002–0.03 in OKLCH). Pure greys look cold and muddy next to a saturated brand colour.
- Lower chroma toward the light and dark ends of a scale and let it peak at the solid step. Light steps with high chroma look neon; dark steps with high chroma look dirty.
- Choose the solid (step 9) so white text on it reaches 4.5:1. The mascot's body colour (`mascotLavender`) is artwork and is not a UI role.
- Record the measured contrast of every text and control pairing in the palette file when a step changes. Compute it; do not estimate by eye.

## Choosing a new colour (method, not taste)
Pick a hue and tone by these steps, compute every value, and record the numbers in `palette.ts`. A colour picked by eye ("a nice mint") is the failure this section exists to stop.
1. Name the job (layer, action, state, container for a hero). Only an action gets the solid violet.
2. Take the hue from the system, never from the air:
   - the mark the surface belongs to (Portfolio's sky pie gives the Portfolio card its sky), or
   - a tertiary hue rotated about 60° from the violet (293), as Material 3 derives its tertiary.
   A hue unrelated to both (the old mint) reads as a different app.
3. Set tone in OKLCH so containers across hues weigh the same: a hero container at L 0.85–0.90 and C 0.05–0.07; a pale panel at L 0.93–0.96 and C 0.02–0.04. Ink on a container is the same hue at L 0.40 or darker (4.5:1 or more); its primary figure at L 0.25 or darker.
4. Controls on a tinted container must lift off it. A white pill on a light card needs both:
   - the face at 1.4:1 or more against the card;
   - a lip about 0.20 darker in L at the card's hue (2:1 or more on the card), plus a soft shadow in that hue.
   White on a pastel with a pale lip (1.3:1 and 1.5:1) blends; this was rejected.
5. Check the whole screen, not the component. Count the hues and solid fills in view: neutrals plus the violet accent, at most one tinted container, and the icons' own colours. If a new colour makes a fourth surface hue, change an existing one or pick from step 2 again.
6. Neutrals are already tinted (`neutral`, hue 293). Never add a flat grey (`#EEEEEE`-style) or a pure black. Start dark text from the tinted step 12 (`#1D1C21`).
Settled for the balance card (Portfolio; Home no longer has one): a raised dark grey slab lit like the 3D icons, near-neutral (OKLCH C 0.004), face `light.balanceCard` `#403F42` shading to `balanceCardDeep` `#333235` from the upper left, a 10% white sheen and 8% rim, a thin 3pt lip `balanceCardLip` `#29282B`, and no drop shadow (a shadow and a 6pt lip made it float over the tabs below); white `onSolid` pills. Rejected before it, so do not offer them again: gradients, slate line texture, slate, solid violet or indigo, lavender (`#DCCDF7`), cream, mint (`#C6EADB`), sky (`#B3D9F9`), flat `#2B2B2B`, and the violet-tinted `#2E2D33`.
## Combining colours
- Proportion: neutrals carry most of the screen, tinted brand surfaces a smaller share, and the solid brand colour is reserved for the single primary action (the 60-30-10 habit). If two things on a screen are solid violet, one of them is wrong.
- One accent per surface. Status colours (positive, negative, warning) appear only for real states and never as decoration.
- Raised surfaces get lighter, not darker, in the light theme (canvas → stage → sheet → white). Separate adjacent layers by a tonal step or a shape edge, not by a dark outline on all four sides.
- Hierarchy comes from contrast and weight before size: primary text `light.text`, secondary `light.textSecondary`, placeholders `light.textPlaceholder`.
- Never let colour be the only signal. Pair a state colour with text, an icon, or a shape (Apple's "differentiate without colour alone"). Do not show buy and sell, or error and success, by hue alone.

## Contrast rules (WCAG 2.2 AA)
- Text under about 18.66 px bold or 24 px regular: 4.5:1. Larger text: 3:1. Placeholder and helper text that carries an instruction meets 4.5:1 too.
- Boundaries that identify a control (input outlines, toggle tracks, focus indicators, meaningful icons): 3:1 against what is next to them (WCAG 1.4.11). A separator that only divides content needs no ratio.
- Inactive controls and pure decoration have no requirement, which is exactly why a primary action must not look inactive when it is available.

## Solid by default, never blended (required)
- The app's default look is solid and gamified. Controls, cards, chips, badges and dialogs are each one plain, solid fill: no gradient faces, no sheen, no translucent washes. Depth is a raised lip in a deeper step of the same hue (`ChunkyButton`, the filter chips, the leverage badge), never a gradient.
- Buttons are `ChunkyButton`: a solid face on its lip. Primary answers take the brand violet (`primary`), destructive ones `red`, trade sides `green`/`red`, and a secondary answer (Back, Cancel) the solid `grey` variant. Do not use gradient or ghost buttons in new work.
- Every surface must stand clearly off what is behind it. White (`light.sheet`) cards, sheets and dialogs over the page or a scrim; the page grey (`colors.surfaceElevated`) for fields and pills on white; white pills on a grey field. Never a grey surface on a grey or dimmed background, and never a pale tint whose edge disappears into the page. A chosen state takes a solid, saturated key (the side's or the brand's button colour), not a pale wash.
- Review step: look at each changed surface on its real background, dimmed or not, and confirm its edge is visible without a border doing the work.

## Buttons and states
- Do not disable a primary action to signal invalid input. Keep it enabled, validate on press, and say what is missing next to the field. A greyed-out button explains nothing and looks broken.
- Use the dimmed state only for "busy" (a request is in flight). Dim the whole control so it keeps its identity; do not repaint it grey.
- Solid buttons: pressed shifts one or two scale steps or moves the face onto its lip. It does not change hue.
- Raised buttons (`ChunkyButton`) use the `light.button.*` tones: a face that shades to a deeper step at its foot, a faint sheen that has cleared above the label, a hairline edge and a lip in a darker step of the same hue, and a soft shadow in the lip's hue so the button rests on the surface. White labels are at least 4.5:1 on every face.
- Every action in a card or flow uses the same primary violet button; colour is never chosen per task or per card. The other `light.button` tones exist for moments outside those flows. Chips (Max, Paste, token) and segmented options use neutral ink, so the button stays the card's one accent.
- Surfaces inside cards are pale grey: fields (`colors.surfaceElevated`) and panels (the tinted `neutral[4]`, such as the receive QR panel) with neutral text. No pale violet panels; violet stays on the action and the content that is the brand (the QR code). A saturated or dark fill is reserved for the one primary action.
- Text selection and carets use `light.selection` (violet at 24%) and `light.caret`; never a solid accent highlight, which hides the selected text.
- Focus: a 2-unit border or ring in `light.focus`, at 3:1 or more against the surface.

## State layers (default for selected, pressed, hover, dragged)
Tabs, chips, segmented options, menu rows, and list rows show interaction state with a state layer (Material 3), not a hand-picked tint or a border. Use this method every time; never choose a state fill by eye.
- The fill is the surface's accent (violet9 `#7F45EC`) at a fixed opacity from `stateLayerOpacity` in `palette.ts`, composited over the exact surface it sits on: hover 8%, pressed 12%, selected 12%, dragged 16%.
- Store the composite as an opaque role in `light` (for example `tabActiveFill` is violet9 at 12% over the bar `#F8F8FA` = `#E9E3F7`). Do not apply translucent fills at runtime; they shift over other backgrounds. A new surface gets its own computed role.
- No border, outline, or edge on a state layer. Borders mark inputs and focus only.
- Exception, by direction: filter chips (Markets, History) are white pills with a hairline; the chosen one takes its own icon's hue from `light.filterTone` (base at 16% over white for the fill, 40% for a 3pt lip, the hue's ink at 4.8:1 or more; 22% and 55% read too loud). No single accent fill for every choice, no dark fill, no outline-only chips (they blend into the page).
- The selected label and icon take the accent's text step (violet11), measured at 4.5:1 or more on the composite. Other text keeps its normal role.
- Selected and pressed use the same opacity; a pressed selected item does not stack a second layer.
- Report the composite, the surface it was computed over, and the label contrast.

## Gradients, fades, and opacity
- Fade a tint to the same tint at zero opacity, never to white, black, or `transparent` of another colour. Mixing toward a different colour passes through a grey band (the "grey dead zone").
- Keep gradient endpoints close in hue (neighbouring steps of one scale). Between distant hues, add a middle stop at a vivid colour between them.
- Use opacity for layering and fading, not to make a lighter version of a colour. For a lighter solid colour, take a lighter step of the scale; translucent fills turn muddy over anything that is not the expected background.
- Use radial fades for glows and light sources, linear fades for edges and scrims. Glows sit behind the subject they light, a little above its centre.

## Shadows and elevation
- On light surfaces, tint shadows with the hue of the surface underneath (a violet-12 shadow on a violet stage), never pure black. Layer a tight, denser shadow with a wide, faint one; one big blurry shadow reads as floating.
- Higher elevation means a larger, softer, lighter shadow. Do not use shadows and heavy borders on the same element.
- For react-native-svg art, build soft shadows from gradients that fade to zero opacity rather than blur filters.

## Shapes, patterns, and decoration
- Default to no decoration: Perpal's surfaces are plain solid roles. Add a shape or pattern only when it is asked for, build it from the scale's tints at reduced opacity, and keep it away from text and controls.
- Use few shapes, unevenly sized and placed off-axis, so they read as scattered rather than arranged. Repeating patterns (rings, dots) fade outward with distance from the subject.
- Keep corner radii and shape language consistent across a screen. Curves on a sheet edge, rounded controls, and round decoration belong together; do not add a sharp-cornered panel among them.
- Draw decoration at a fixed logical size, centred on its subject, and let the container clip it. Never scale decoration from the window size (see `perpal-mobile-layout`).
- Mark decorative art as hidden from accessibility services and non-interactive.

## Review checklist
| Check | Pass when |
| --- | --- |
| Roles | Every colour maps to a palette role; no new hex value in a component. |
| Accent budget | Exactly one solid brand element per view: the primary action. |
| Text contrast | Every text pairing measured at 4.5:1, or 3:1 for large text. |
| Control contrast | Input outlines, focus, and meaningful icons at 3:1. |
| State signals | Every state has text, an icon, or a shape as well as a colour. |
| Fades | Every fade ends at the same hue at zero opacity; no grey band. |
| Layering | Adjacent surfaces differ by a tonal step or a shape edge. |
| Decoration | Few shapes, faded outward, hidden from accessibility, fixed size. |
| Buttons | The primary action is never greyed out to signal invalid input. |
| State layers | Selected, pressed, hover, and dragged fills are the accent at the `stateLayerOpacity` value over their surface, opaque, borderless, label at 4.5:1. |

Report measured ratios for the pairings you changed. A screenshot on a device is still required to judge the result; TypeScript cannot check colour. Follow the verification limits in `AGENTS.md`.

Read [Design and industry sources](references/evidence.md) when evaluating a palette change or extending the standard.
