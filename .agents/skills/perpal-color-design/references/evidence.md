# Design and industry sources
Content from these sources is summarised and paraphrased for this guide.

## Scales and roles
- **Radix Colors.** Each colour is a 12-step scale where every step has a documented job: backgrounds, component fills, borders, solid fills, and two text steps tuned for contrast on the scale's own backgrounds. Perpal's `violet` and `neutral` scales follow the same step assignments. Radix also warns that strongly saturated greys can clash with colourful components. [Understanding the scale](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale) · [Composing a palette](https://www.radix-ui.com/colors/docs/palette-composition/composing-a-palette)
- **Material Design 3.** Colours are assigned by role (primary, containers, surfaces, outline, error) rather than by hex value. M3 replaced elevation-by-opacity overlays with tone-based surface containers, and derives secondary and neutral colours from the primary hue at progressively lower chroma. [Color roles](https://m3.material.io/styles/color/roles) · [Tone-based surfaces](https://m3.material.io/blog/tone-based-surface-color-m3) · [Adjusting colours](https://m3.material.io/styles/color/advanced/adjust-existing-colors)
- **Refactoring UI (Wathan and Schoger).** Most of an interface is grey, so define 8–10 greys and several shades of each brand colour up front, and give greys a tint of the brand temperature. [Building your colour palette](https://refactoringui.com/previews/building-your-color-palette/)

## Perceptual colour
- HSL lightness is not perceptual: yellow and blue at the same HSL lightness differ hugely in luminance. OKLCH lightness tracks perceived lightness, which is why Tailwind v4 moved its palette to OKLCH. Perpal's scales were generated in OKLCH at hue 293°. [Accessible palettes with OKLCH](https://handoff.design/css-color/accessible-color-palettes/) · [OKLCH and APCA colour systems](https://accessibility.build/guides/oklch-apca-color-systems)

## Contrast and accessibility
- **WCAG 2.2.** 4.5:1 for normal text, 3:1 for large text, and 3:1 for the visual parts needed to identify controls and meaningful graphics (1.4.11). Inactive components and pure decoration are exempt. [Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [MDN colour contrast](https://developer.mozilla.org/en-US/docs/Web/Accessibility/Guides/Understanding_WCAG/Perceivable/Color_contrast)
- **Apple.** Use colour consistently for interactivity and status, and differentiate with placement, shape, or icons in addition to colour. [Differentiate without colour alone](https://developer.apple.com/help/app-store-connect/manage-app-accessibility/differentiate-without-color-alone-evaluation-criteria)
- **Disabled buttons.** A disabled submit button does not tell users what is wrong and feels broken when they believe their input is valid. Keep the action available and validate on submit. [Adam Silver](https://adamsilver.io/blog/the-problem-with-disabled-buttons-and-what-to-do-instead/)

## Gradients, shadows, and depth
- **Gradients.** Interpolating between distant hues in sRGB passes through a desaturated grey middle. Keep endpoints close or add a vivid midpoint, and fade to the same hue at zero opacity. [Josh Comeau, beautiful gradients](https://joshwcomeau.com/css/make-beautiful-gradients/) · [CSS-Tricks, the grey dead zone](https://css-tricks.com/the-gray-dead-zone-of-gradients/)
- **Shadows.** Realistic shadows layer several offsets and blurs, grow softer and lighter with elevation, and take a tint from the surface below rather than pure black. [Josh Comeau, designing shadows](https://joshwcomeau.com/css/designing-shadows)

## Perpal application
- **Sign-in.** One solid violet element (the primary action) on a white sheet over a plain solid stage. The product owner chose no patterns, glows, or gradients behind the character; keep that surface a single flat role.
- **Dark trading screens.** These still use `colors.*`. Moving them to a dark counterpart of these scales is a separate change. Do not apply `light.*` roles to a dark surface.
