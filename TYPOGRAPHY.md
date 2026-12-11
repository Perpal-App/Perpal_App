# Perpal typography

Use **Poppins for brand moments** and **the operating system’s sans serif for the interface and financial data**. Poppins gives the mascot, welcome screen, buttons, celebrations, and milestones a distinct voice. The `perpal` wordmark alone is Figtree Bold, outlined as a shape, so it needs no font file. [Figtree](https://github.com/erikdkennedy/figtree) (SIL OFL 1.1). San Francisco on iOS and the Android system sans, typically Roboto, keep forms and dense data familiar and add no font files. [Poppins design and language coverage](https://github.com/itfoundry/Poppins) · [Apple system fonts](https://developer.apple.com/fonts/) · [Android system font configuration](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/data/fonts/fonts.xml)

## Free options considered

| Option | Best fit for Perpal | License and decision |
| --- | --- | --- |
| Poppins | Welcome and celebration titles, brand buttons, fields on brand surfaces, toasts | SIL OFL 1.1. Keep the bundled faces for display. The bundled build lacks tabular figures. [Poppins license](assets/fonts/poppins/OFL.txt) |
| San Francisco and Android system sans | Navigation, forms, trading, portfolio, balances, and comparisons | Use the fonts installed on the device through platform APIs. Adopt for app UI and data. Leave Apple’s downloadable font files out of the bundle. [Apple Fonts](https://developer.apple.com/fonts/) · [Android system configuration](https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/data/fonts/fonts.xml) |
| Inter | Bundled (Medium, SemiBold, Bold) for figures and the rows that carry them, starting with the Portfolio asset rows (`typography.assetTicker`, `assetValue`, `assetDetail`, `assetAmount`) | SIL OFL 1.1. Chosen for dense data: a tall x-height, tabular figures and slashed zero. [Inter features](https://rsms.me/inter/) · [Inter license](assets/fonts/inter/OFL.txt) |
| Bricolage Grotesque | An expressive display alternative for a future brand refresh | SIL OFL 1.1. Its width and optical-size axes offer more display character. It would change the existing brand voice. [Foundry and license](https://github.com/ateliertriay/bricolage#license) |
| Geist Sans and Geist Mono | Geometric headlines and a separate face for technical identifiers | SIL OFL 1.1. Consider the mono face for a dedicated technical surface if one is needed. [Vercel Geist](https://github.com/vercel/geist-font#license) |

The OFL allows commercial use and bundling. Keep the applicable notices and license with distributed font files. Add only the faces in use, use official sources, and check the license for the exact files and any reserved names before modifying or subsetting them. [SIL Open Font License FAQ](https://openfontlicense.org/ofl-faq/)

## App roles

| Content | Use |
| --- | --- |
| Perpal wordmark, welcome headline, quest or achievement title | `PerpalWordmark` (outlined Figtree Bold), or `typography.welcome`, `typography.button` in Poppins Bold. |
| Page title, navigation, form label, button, caption, or explanatory copy | Shared `typography` roles or the appropriate text role from `interfaceType`. |
| Prices, balances, percentages, fees, leverage, PnL, and numeric input | `interfaceType` figure, amount, or keypad roles. They request `tabular-nums` for stable digit widths. |
| Addresses, signatures, and debug IDs | Platform monospace when fixed character widths help inspect an identifier. |

Use the shared role before a local override. Keep UI copy at regular or medium weight and use semibold or bold for stronger hierarchy. Maintain right alignment in comparison columns and keep the sign, decimal mark, and unit visible. Tabular figures align individual digits of the same weight. Changes in sign, digit count, or punctuation can still change a value’s total width. Font selection leaves the existing number format and precision intact. [React Native text styles](https://reactnative.dev/docs/text-style-props#fontvariant) · [Apple typography](https://developer.apple.com/design/human-interface-guidelines/typography)

Keep base sizes in logical units and let system text size drive reflow. Wrap, grow, or stack the layout when labels and values need space. When changing a type role, review it alongside long currency values, minus signs, decimals, and localized copy at default and large system text settings. Use the [Perpal mobile layout skill](.agents/skills/perpal-mobile-layout/SKILL.md) for the device matrix.

## Implementation

- `src/theme/fonts.ts` owns the shared brand and app type scale. `src/theme/interfaceType.ts` owns the native text and tabular data roles. Import both through `src/theme/tokens.ts` in screens and components.
- `app.config.ts` registers all bundled Poppins faces through Expo Font. Use the exact PostScript face name for a bundled face. System families use `fontWeight`. Keep font loading local to the native build. [Expo Font configuration](https://docs.expo.dev/versions/v57.0.0/sdk/font/#configuration-in-app-config)
