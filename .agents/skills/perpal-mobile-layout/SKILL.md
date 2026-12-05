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
- Radii are concentric: a nested corner's radius is its parent's radius minus the gap between them (inner = outer − padding), so both curves share one centre and the band between them stays even. Values stay on the 8-point scale. The floating `ActionCard` is 40 (the phone's corner less its 8 margin), its content 16 in takes 24, and anything in a field's corner 16 further in takes 8. Controls centred on an edge rather than in a corner (chips, buttons, segmented options) are full pills. Never give a nested surface its parent's radius.
- Never make required text scroll or cut inside its box. Fit a single-line value (an address) by computing its size from the measured width, and keep the full value available to copy and to screen readers.
- Short tasks (receive, swap, send) open in `ActionCard`, a floating card over the current screen, instead of a separate screen. A new screen is for a destination, not a task.
- `ActionCard` owns the keyboard for every card: it lifts above the keyboard with `KeyboardAvoidingView` `padding` on both platforms (the app is edge to edge on Android, so the window does not resize), shrinks, and scrolls its body. Card content never adds its own keyboard handling, and every field and the action stay reachable with the keyboard open.
- A card opens with data the app already has. Shared data (wallet balances, the Phoenix snapshot, fee quotes) comes from a session-wide cache and refreshes behind the visible figures; a card never shows a "checking" state for data another screen has loaded. Placeholders hold the layout while a first read is genuinely pending.
- Card forms are built only from the shared fields in `src/features/portfolio/components/cardForm/` (`CardField`, `AmountField`, `AddressField`, `SegmentedField`, `DetailRows`), so every card lines up the same way:
  - Each field is a grey surface (24 in the card's 40) with its label always visible at its top (NN/g: placeholders are not labels), the value under it, and secondary facts (available, Max) on a foot line.
  - Every line in a field holds its height (`minHeight`) whatever it shows, so a balance landing, a figure being typed, or an address being pasted never moves the card.
  - Amounts and changing figures roll digit by digit (`RollingText`; typed amounts through `RollingAmountInput`), the way iOS animates a number. Amounts use `typography.amountEntry` (tabular) wherever an amount is entered or reviewed; secondary figures use `caption` with tabular digits; every value is the interface face. Mono is only for the fitted address line on the receive QR.
  - Addresses are one line: while editing the input scrolls on its line; otherwise the middle is elided (start and end kept, as wallets do). The full address is always shown before signing.
  - Fields sit 8 apart as one group; the card's action gets 16 above it.
- A choice made inside a card (a token, a wallet, a network) opens in a `StackedCard` through `useActionCardLayer`, never an anchored dropdown: a card centred on the screen, up to 360 wide and 70% tall, with one quiet label naming the choice ("Select token"), rows of 64 (logo 40, name with its source, balance at two decimals, a tick and the selected state layer), closed by choosing, tapping outside, or Android back. The card is 32 with rows 16 in, so rows take 16.
- Reviews before money moves follow one layout (`WithdrawReviewStep`): the task's 3D icon, the exact token amount large with a fiat estimate under it, one `DetailRows` row per fact ending in an emphasised Total, the full destination address on its own field (shortened addresses are what address poisoning imitates), a one-line note, and one labelled `ChunkyButton` with the action's verb. No slide-to-confirm. Inside an `ActionCard` the review takes over the card header (title and back arrow) through `useActionCardHeader` instead of drawing a second header.
- `ActionCard`s have no title and no close button. Their content says what they are; they close by dragging down (from the grabber or anywhere, once the body is at its top) or tapping outside, plus Android back and the screen-reader escape. Guards against accidental closes are part of the contract: the drag starts after 12pt and fails sideways, closes only past a third of the card's height or on a deliberate flick, the first outside tap with the keyboard up only hides the keyboard, outside taps are ignored for 350 ms after opening, and a step that is signing calls `useActionCardLock(true)` so nothing can close it. A review step shows only a back arrow inside a card.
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
