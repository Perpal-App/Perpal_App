import { useId } from 'react';
import Svg, { Defs, G, Mask, Path } from 'react-native-svg';

import { light } from '@/theme/tokens';

/**
 * "Perpal" in Nunito ExtraBold (SIL Open Font License 1.1, The Nunito Project Authors,
 * https://github.com/googlefonts/nunito; the OFL allows outlines in a logo), outlined: the glyphs at
 * 1000 units to the em, the font's own kerning (P–e pulled in 27), and the whole word tracked 12 units
 * tight, as the reference sets it. Drawn puffed, like a balloon (see the component below). The final
 * "l" drops Nunito's small hooked foot for a plain stem with a full round end, as the "r" and "p" have:
 * at logo size the hook read as a stub, and its upturned top caught the shine as a stray white line.
 */
const LETTERS = 'M149 769Q111 769 91.0 748.0Q71 727 71 689V134Q71 95 91.5 75.0Q112 55 150 55H393Q511 55 575.0 114.5Q639 174 639 280Q639 386 575.0 446.0Q511 506 393 506H226V689Q226 727 206.5 748.0Q187 769 149 769ZM226 386H367Q427 386 458.5 359.0Q490 332 490 280Q490 228 458.5 202.0Q427 176 367 176H226Z M938 771Q851 771 788.5 739.5Q726 708 692.5 650.5Q659 593 659 515Q659 439 691.0 381.5Q723 324 780.5 291.5Q838 259 911 259Q964 259 1007.0 276.5Q1050 294 1081.0 326.5Q1112 359 1128.0 405.5Q1144 452 1144 509Q1144 528 1132.0 537.5Q1120 547 1097 547H783V469H1035L1019 483Q1019 442 1007.0 414.5Q995 387 972.5 373.0Q950 359 917 359Q880 359 854.0 376.0Q828 393 814.0 425.0Q800 457 800 502V510Q800 586 835.5 622.0Q871 658 941 658Q965 658 996.0 652.0Q1027 646 1054 633Q1077 622 1095.0 625.5Q1113 629 1123.0 642.0Q1133 655 1134.5 672.0Q1136 689 1127.0 705.5Q1118 722 1097 733Q1063 752 1020.5 761.5Q978 771 938 771Z M1298 769Q1260 769 1240.0 749.0Q1220 729 1220 692V337Q1220 300 1239.5 280.5Q1259 261 1294 261Q1330 261 1349.0 280.5Q1368 300 1368 337V389H1358Q1370 329 1411.0 296.0Q1452 263 1517 259Q1542 257 1555.5 271.5Q1569 286 1570 319Q1572 350 1557.5 368.0Q1543 386 1509 390L1486 392Q1429 397 1401.5 425.0Q1374 453 1374 506V692Q1374 729 1354.5 749.0Q1335 769 1298 769Z M1696 949Q1659 949 1639.5 929.5Q1620 910 1620 872V337Q1620 300 1639.5 280.5Q1659 261 1694 261Q1731 261 1750.0 280.5Q1769 300 1769 337V405L1758 366Q1773 318 1818.5 288.5Q1864 259 1923 259Q1987 259 2035.5 290.0Q2084 321 2111.0 378.0Q2138 435 2138 514Q2138 593 2111.0 651.0Q2084 709 2036.0 740.0Q1988 771 1923 771Q1865 771 1820.0 742.5Q1775 714 1759 668H1771V872Q1771 910 1751.5 929.5Q1732 949 1696 949ZM1878 658Q1910 658 1934.5 642.0Q1959 626 1972.5 594.5Q1986 563 1986 514Q1986 441 1956.0 406.5Q1926 372 1878 372Q1846 372 1821.5 387.0Q1797 402 1783.0 433.5Q1769 465 1769 514Q1769 587 1799.0 622.5Q1829 658 1878 658Z M2384 771Q2330 771 2287.0 750.0Q2244 729 2220.0 693.0Q2196 657 2196 612Q2196 558 2224.0 526.5Q2252 495 2315.0 481.5Q2378 468 2482 468H2535V546H2483Q2432 546 2400.5 551.5Q2369 557 2355.5 570.0Q2342 583 2342 606Q2342 634 2361.5 652.0Q2381 670 2418 670Q2447 670 2469.5 656.5Q2492 643 2505.0 619.5Q2518 596 2518 566V451Q2518 407 2498.0 388.5Q2478 370 2430 370Q2403 370 2371.5 376.5Q2340 383 2302 398Q2280 408 2263.0 402.5Q2246 397 2237.0 382.5Q2228 368 2228.0 350.5Q2228 333 2238.0 316.5Q2248 300 2271 292Q2318 273 2359.5 266.0Q2401 259 2436 259Q2513 259 2562.5 281.5Q2612 304 2637.0 350.5Q2662 397 2662 470V692Q2662 729 2644.0 749.0Q2626 769 2592 769Q2558 769 2539.5 749.0Q2521 729 2521 692V655L2528 661Q2522 695 2502.5 719.5Q2483 744 2453.0 757.5Q2423 771 2384 771Z';
/** The final "l": one tall, narrow stem, so the shine along its edge read as a white strip. It carries none. */
const L_STEM = 'M2839 771Q2801 771 2782.0 750.0Q2763 729 2763 692V123Q2763 85 2782.5 65.5Q2802 46 2839 46Q2875 46 2894.5 65.5Q2914 85 2914 123V692Q2914 729 2894.5 750.0Q2875 771 2839 771Z';
const PATH = `${LETTERS} ${L_STEM}`;
/** The ink's box, padded by the softening edge and the side's drop, so the word fills its width exactly. */
const VIEW_BOX = '59 34 2867 960';
const ASPECT = 960 / 2867;
/** The puffed edge, in font units: round-joined, so every corner swells a little, as a balloon's does. */
const PUFF = 22;
/** How far the deeper side sits under the face: a subtle depth, as the balloon figures carry. */
const SIDE = 30;
/** How far the face sits from its shine: what is left uncovered along the upper left is the shine. */
const SHINE = 'translate(10 22)';

/**
 * The logotype puffed like a balloon, in solid colours only, from the mascot's own lavender: the deeper side
 * in its deep step dropped a little under the word; the face in its body lavender, its corners swelled by a round-joined
 * edge; and a shine as the 3D icons carry theirs, cel-shaded, with no fade: the word in white,
 * then the face over it offset a little down and right, both clipped to the letters, which leaves a crisp
 * light crescent along every upper-left edge.
 */
export function PerpalRoundWordmark({ width }: { readonly width: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const tone = light.balloon.brand;
  return (
    <Svg height={width * ASPECT} viewBox={VIEW_BOX} width={width}>
      <Defs>
        {/* A mask, not a clip: a clip ignores strokes, and the letters' puffed edge is a stroke. */}
        <Mask id={`${uid}m`} maskUnits="userSpaceOnUse">
          <Path d={PATH} fill={light.textOnSolid} stroke={light.textOnSolid} strokeLinejoin="round" strokeWidth={PUFF} />
        </Mask>
      </Defs>
      {/* The side: the word in the deep violet, dropped a little. */}
      <G transform={`translate(0 ${SIDE})`}>
        <Path d={PATH} fill={tone.deep} stroke={tone.deep} strokeLinejoin="round" strokeWidth={PUFF} />
      </G>
      {/* The face, puffed by its round-joined edge, in white: the shine, where it shows. */}
      <Path d={PATH} fill={tone.light} stroke={tone.light} strokeLinejoin="round" strokeWidth={PUFF} />
      {/* The lavender face over it, shifted down and right, inside the letters only. */}
      <G mask={`url(#${uid}m)`}>
        <G transform={SHINE}>
          <Path d={PATH} fill={tone.base} stroke={tone.base} strokeLinejoin="round" strokeWidth={PUFF} />
        </G>
      </G>
      {/* The "l" in its plain face over everything, so no shine shows on it. */}
      <Path d={L_STEM} fill={tone.base} stroke={tone.base} strokeLinejoin="round" strokeWidth={PUFF} />
    </Svg>
  );
}
