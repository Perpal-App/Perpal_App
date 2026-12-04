---
name: perpal-mobile-layout
description: Build, debug, and review adaptive Perpal Expo and React Native layouts across device sizes, aspect ratios, safe areas, keyboards, and system text sizes. Use for mobile UI changes that affect layout, sizing, scrolling, or controls.
---

# Perpal mobile layout

Keep the same visual hierarchy, base component sizes, reading order, and available actions across phones. Adapt the arrangement to the available space. System text and display preferences can change how much space a component needs.

## Start with the available space

1. For a regression, identify the screen and state, OS, logical window size, font and display settings, and whether the keyboard or an overlay is visible. Compare a working configuration with the failing one when evidence is available. Trace the first container that constrains or clips its children before changing tokens.
2. Inspect `src/components/layout/AppScreen.tsx`, `src/components/layout/useContentGutter.ts`, and `src/theme/tokens.ts` before introducing a screen shell, gutter, width threshold, or touch target size. Reuse bundled fonts, semantic typography, and spacing tokens.
3. Use `useWindowDimensions()` for window-level decisions and `onLayout` for a nested pane, chart, or constrained parent. Use the actual inner width after gutters and insets when deciding whether content fits. Preserve entered amounts, focus, navigation, and scroll position during resize.

## Required implementation rules

- Use logical units for typography, icons, spacing, and controls. Do not multiply those values by a reference-device ratio, physical pixels, device model, `PixelRatio`, or a global scale transform. Density is useful for raster resolution and pixel alignment. `fontScale` can inform reflow. React Native owns text scaling.
- Let the parent bound width and let content determine height. Use Flexbox, `flexShrink: 1` on flexible row content when needed, wrapping or stacked rows, and `minWidth`/`maxWidth` constraints. Center a bounded content column on wide windows. Reuse `layout.compactWidth` for the compact gutter. Add a breakpoint only for a concrete reflow tied to the width its contents need.
- Use `AppScreen` for regular screens. Give each vertical region one scroll owner. A virtualized list supplies its own scroll with `AppScreen scroll={false}`. Let scroll content grow beyond the viewport. Use the shell's pinned `footer` for persistent actions. A floating `overlay` needs reserved space equal to its measured occlusion. Avoid fixed viewport heights and nested same-axis scrolling for forms and flow content.
- Assign each safe-area edge, app navigation inset, and keyboard inset to one owner. Use `useSafeAreaInsets()` where the shell or navigator has not already applied that edge. Background art may bleed under system bars. Content and actions stay within the usable area. With the keyboard open, the focused input, errors, and required action must be reachable. Account for insets at the native modal or sheet boundary if it has a separate layout root.
- Allow system text scaling. Wrap labels and let controls grow vertically. Do not use `allowFontScaling={false}`, `adjustsFontSizeToFit`, tight `lineHeight`, or font caps to fit required text. Any constrained decorative or dense presentation needs a visible route to equivalent legible information. Use `layout.minTouchTarget` in both dimensions for touch controls and keep hit regions separate. A small icon can sit within a full-size hit region.
- Space and size on the 8-point grid: padding, gaps, margins, and component sizes are multiples of 8 (8, 16, 24, 32, 40, 48), with 4 only for tight internal gaps. Use the `spacing` tokens that are multiples of 8 by default.
- Radii come from an 8-point scale and step down 8 per nesting level: cards and sheets 32, surfaces inside them 24, plates on those 16, small marks 8, buttons and chips full pills. Never give a nested surface the same radius as its parent, and never skip more than one step. Where a child sits on its parent's padding of 8, the step is exactly concentric (16 − 8 = 8).
- Never make required text scroll or cut inside its box. Fit a single-line value (an address) by computing its size from the measured width, and keep the full value available to copy and to screen readers.
- Short tasks (receive, swap, send) open in `ActionCard`, a floating card over the current screen, instead of a separate screen. A new screen is for a destination, not a task.
- Write taglines, subtitles, and other single supporting lines to fit on one line by default: at the default text size, on a 320-point window, inside the compact gutter. Fit comes from short copy and a small semantic type style (`typography.bodyCompact` or `caption`), never from `numberOfLines`, `adjustsFontSizeToFit`, or a font-size cap. At larger system text sizes the line wraps and stays centred.
- Keep amounts, units, fees, leverage, liquidation, and confirmation details legible at full displayed precision. Stack labels and values or give long values their own rows. Keep all required details and the confirmation reachable through the intended flow at narrow widths and large text sizes. A layout change must preserve signing semantics.
- Give charts, mascot animations, and images measured or capped bounds and preserve their aspect ratio. Reclaim space from decorative content on short screens before constraining forms. Animate transforms or opacity within the resulting layout. Review the settled layout, reduced motion, and fallback artwork.

## Review and verification

Check the changed surface against the applicable rows. Window dimensions are reproduction examples in logical units. Product support and component breakpoints come from the app and its actual content.

| Window or setting | Check |
| --- | --- |
| Narrow and short phone, around 320 × 568 or 360 × 640 | Readable hierarchy, no clipping or incidental horizontal scroll, required actions reachable. |
| Typical and large or tall phones, around 390 × 844 and 430 × 932 | Comparable component scale at default settings, bounded hero and chart sizes, consistent gutters. Include both platforms when affected. |
| Cutout, keyboard, and accessibility text | Exercise long labels, large amounts, relevant error states, and the largest OS text setting on the affected platforms. Include Android display-size changes and gesture or three-button navigation when those can affect the layout. |
| Landscape, resized window, or tablet where the build supports it | Verify a short viewport and any wide-window or pane layout. Check both sides of every breakpoint you add or change. |

Use an authorized native build when available. Capture representative screenshots and pair them with scroll, keyboard, focus, or tap checks as applicable. Use sanitized states. Verify funding and signing layouts without executing a real transaction for a layout check.

Record the configurations and states actually checked. Report missing cases as visually unverified. TypeScript cannot establish that a layout fits. Follow the verification and server restrictions in `AGENTS.md`.

Read [Platform and industry sources](references/evidence.md) when evaluating a production approach or changing the standard.
