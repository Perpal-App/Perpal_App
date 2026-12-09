---
name: perpal-icons
description: Draw, edit, and review in-app icons for Perpal's Expo and React Native UI in the shared game-icon style. Use for any change that adds, redraws, or recolours an icon, glyph, badge, or small illustration shown in the app.
---
# Perpal game icons
Perpal has three icon families: 3D objects for rows, stat cards, and gamified labels; flat game icons for small inline marks; and line icons for interface chrome. Within each family every icon follows one pattern. References: `src/assets/svg/icons3d/Icon3D.tsx`, `src/assets/svg/game/BoltIcon.tsx`, and `src/assets/svg/EyeIcon.tsx`.

## Construction
1. **Grid.** Draw on a 24 × 24 viewBox. Keep about 1.5 units clear on every side so the rounding and the shade never touch the edge.
2. **Full, chunky masses.** One solid silhouette, or a small group of separate chunky masses (rising bars): wide masses, short thick limbs, no thin spikes or hairline strokes. The icon must still read as its shape when filled flat at 16 points.
3. **Gooey corners.** Round every corner geometrically into the path (cut back along both edges and join with a curve; about 2 units on the 24 grid, more on obtuse corners). Do not get roundness from a fat `stroke` around a sharp polygon: a stroke is ignored by clip paths, so the shade below breaks into an outline.
4. **Cel shade.** Draw the shape in the shade colour, then the same shape in the base colour translated about (−1, −1.2), clipped to the shape. This leaves a crisp crescent along the lower and right edges, the same lighting as the mascot.
5. **One highlight.** A single round-capped stroke, 1.5–1.8 units wide, in the light tint, along the upper-left edge of the largest mass. One per icon.
6. **Colour.** Flat colours only: a base, a shade one step deeper, and a light tint of the same hue, added to `light.*` in `src/theme/palette.ts` (for example `gold`, `goldShade`, `goldLight`). No gradients, no outlines, no drop shadows, no hex values in the component.

## 3D icons (rows, stat cards, gamified labels)
**Default for every new or changed in-app icon:** a 3D object from `Icon3D`, with no container, at the full size of its slot. This covers the tab bar, settings rows, stat cards, menus (the quick actions), and gamified labels. Tab icons stay in full colour in every state, as in gamified tab bars; the selected chip and its label mark selection. Use a plate only where the mark is always shown on one (the X logo), and a line icon only for small controls inside dense data views.
Settings rows, the Profile stat card, and other places where an icon labels an item use 3D objects from `src/assets/svg/icons3d/`: `Icon3D` by name, built on `Object3D`.
- The icon is the object itself (an envelope, a bolt, a calendar), not a glyph on a plate. Use a container only where the mark is always shown on one, such as the X logo's dark plate (`XTile3D`). A container never shrinks its mark: the X takes 60% of its plate.
- One light from the upper left for every icon: the face is a gradient from `light` to `base`, a soft glow sits on its upper left, and the side is the silhouette in `deep` dropped 1.3 units. A short, soft contact shadow sits under each object. Same depth and material on every icon.
- Objects fill the 24 grid edge to edge, and the slot is the icon's size (28 in a row, 32 on the stat card), so nothing pads the icon smaller than it is given.
- Line-built objects (arrows, rings) use a 3.4 stroke with round caps and joins, extruded the same way, with a thin white highlight along the top.
- Details are white marks on the face (the envelope flap, the info dot and stem, calendar rings and dates).
- Colours are the `light.object3d*` roles (`light`, `base`, `deep`), by meaning: blue mail and portfolio (pie), ink X, red sign out, violet info, swap, and profile (person), gold progress, green trades (money bag), receive (QR code, the wallet convention), and deposit (a chunky plus), sky dates, orange home (house), retry, withdraw (paper plane, the wallet send mark), red `trendDown` for every falling figure (never the green `trend`), violet `tradingAccount` (a rounded board with three white candlesticks: the Trading Account) and orange `wallet` (a rounded wallet with its flap and a white clasp: the main wallet), both in `accountIcons3d.tsx`, orange `edit` (a chunky pencil on a slant with a white band and a graphite tip, also in `accountIcons3d.tsx`: editing something already set, such as a TP/SL), amber `warning` (a chunky triangle with every corner rounded in the path and a white stem and dot, in `object3dAmber`, also in `accountIcons3d.tsx`: something to know before going ahead, such as an order that changes the trade already open), the token checks in `checkIcons3d.tsx`: sky `pool` (a chunky water drop with a white glint: pool liquidity), sky `drops` (three chunky drops, one large behind two smaller ones edged in deep sky, each with a white glint: liquidity across pools), blue `activity` (three rounded bars rising left to right with white caps: recent trades), gold `crown` (three rounded points over a band with a white stripe: the top holders), violet `shield` (a rounded shield with a white tick: mint authority), sky `freeze` (a line-built snowflake, 2.8 strokes: freeze authority), and sky `hourglass` (two rounded caps over a waisted glass, gold sand low with a little left above and a thread between, a white glint: time to the next update); blue `search` (a line-built magnifier: a 3.4 lens ring, a thicker 4.4 handle down to the right extruded with it, a pale sky glass lens with a white reflection arc and sparkle, in `accountIcons3d.tsx`: search and its empty states), gold `perp` (a chunky line-built infinity loop, 3.4 round stroke, in `object3dGold`, also in `accountIcons3d.tsx`: a perpetual, the lesson on what a perp is), sky `transfer` (two flat arrows, right over left, with a clear gap between them, line-built: moving funds between the app's own accounts, never the swap mark), red `bullseye` (a board with a white ring and bull, a blue dart with gold flights in its centre: take profit / stop loss), white `analysis` (a white pie with one paler slice pulled out: portfolio analysis on the graphite card), blue `size` (the `coins` stack of three rounded slabs with white rim marks, in blue: a position's size), green `dollar` (a chunky line-built S with its bar: a price), green `pump` and red `dump` (a chunky filled arrow, wide rounded head on a short thick shaft, up-right or down-right: a position's direction on its result), sky `tag` (a quoted rate), violet `gauge` (a market reference), orange `roundTrip` (swapping back), orange `leverage` (a multiplier dial: round body, five white ticks on the upper arc, a white needle to the right, a white hub with a deep-orange ×), gold `coins` (a stack of three rounded coin slabs: collateral), amber `bell` (notifications: a chunky bell, flared rim, round clapper, in `object3dAmber` so it holds on white and on its chip; the Home trigger is a small 36pt raised white key on a `filterKey.gold` lip), sky `news` (a folded newspaper with a white headline block), blue `book` (the order book, on the open-book outline: one rounded frame, tops arching to the spine and feet curving under it, in `object3dBlue`, with two pages inside in the paler `object3dBookPage` and a spine gap between them; the frame stays in the icon's hue, never a dark outline), and trending (`fire`: a round base, one S-curved main tongue leaning right, a smaller tongue each side, every tip rounded, a gold core nested low in the middle in `object3dGold` base and light).
- Shading uses gradients that fade to zero opacity, never blur filters; gradient ids come from `useId`.
- Add an icon by adding an entry to `Icon3D`; never draw a one-off.

## Line icons (interface chrome and solid surfaces)
Game icons are for gamified moments: rewards, streaks, progress, badges. Interface chrome and labels sitting on a solid colour surface (the Profile stat card, toolbars, settings rows) use line icons instead, from `src/assets/svg/`, because shaded multi-colour marks on a coloured surface read as stickers.
- Hand-coded SVG on the same 24 grid: one colour, a 1.8 stroke, round caps and joins, about 2 units of clear space, optically centred.
- White on solid colour surfaces; `colors.textPrimary` or `textSecondary` on neutral surfaces.
- One weight and one size per row of icons; never mix line and game icons in the same row.

## Use in the app
- Icons live in `src/assets/svg/game/`, one component per icon, taking `size` and a unique `id` for the clip path (two icons on one screen must not share an id).
- Minimum size 16 points; 18–24 in text rows, larger in hero or reward moments. The icon sits on the text's centre line.
- Decorative icons are hidden from screen readers; the text beside them carries the meaning. An icon that is the only label of a control needs an `accessibilityLabel` on the control.
- Colour carries meaning consistently: gold for energy, XP, and rewards; mint for trading activity; sky for dates and time; violet for the brand; green, orange, and red only for their states (see `perpal-color-design`).
- Existing icons drawn in another style (tab bar, funding actions) are migrated to this pattern when they are next changed.

## Review checklist
| Check | Pass when |
| --- | --- |
| Silhouette | Reads as its shape filled flat at 16 points; no thin parts. |
| Corners | Rounded in the path, not by a stroke. |
| Shade | Crescent along the lower right only, from an offset clipped copy. |
| Highlight | Exactly one, upper left, round caps. |
| Colour | Base, shade, and light from palette roles; no gradient or outline. |
| Size and id | Takes `size` and a unique clip `id`; at least 16 points. |

Render the icon at 16, 24, and a large size on the real background before committing. TypeScript cannot check a drawing. Follow the verification limits in `AGENTS.md`.
