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

## Buttons and states
- Do not disable a primary action to signal invalid input. Keep it enabled, validate on press, and say what is missing next to the field. A greyed-out button explains nothing and looks broken.
- Use the dimmed state only for "busy" (a request is in flight). Dim the whole control so it keeps its identity; do not repaint it grey.
- Solid buttons: pressed shifts one or two scale steps or moves the face onto its lip. It does not change hue.
- Raised buttons (`ChunkyButton`) use the `light.button.*` tones: a face that shades to a deeper step at its foot, a faint sheen that has cleared above the label, a hairline edge and a lip in a darker step of the same hue, and a soft shadow in the lip's hue so the button rests on the surface. White labels are at least 4.5:1 on every face.
- Every action in a card or flow uses the same primary violet button; colour is never chosen per task or per card. The other `light.button` tones exist for moments outside those flows. Chips (Max, Paste, token) and segmented options use neutral ink, so the button stays the card's one accent.
- Surfaces inside cards are pale: grey fields (`colors.surfaceElevated`) and pale violet panels (violet3–4, such as the receive QR panel) with dark text. A saturated or dark fill is reserved for the one primary action.
- Text selection and carets use `light.selection` (violet at 24%) and `light.caret`; never a solid accent highlight, which hides the selected text.
- Focus: a 2-unit border or ring in `light.focus`, at 3:1 or more against the surface.

## State layers (default for selected, pressed, hover, dragged)
Tabs, chips, segmented options, menu rows, and list rows show interaction state with a state layer (Material 3), not a hand-picked tint or a border. Use this method every time; never choose a state fill by eye.
- The fill is the surface's accent (violet9 `#7F45EC`) at a fixed opacity from `stateLayerOpacity` in `palette.ts`, composited over the exact surface it sits on: hover 8%, pressed 12%, selected 12%, dragged 16%.
- Store the composite as an opaque role in `light` (for example `tabActiveFill` is violet9 at 12% over the bar `#F8F8F8` = `#E9E3F7`). Do not apply translucent fills at runtime; they shift over other backgrounds. A new surface gets its own computed role.
- No border, outline, or edge on a state layer. Borders mark inputs and focus only.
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
