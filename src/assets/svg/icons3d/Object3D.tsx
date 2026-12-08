import { useId, type ReactNode } from 'react';
import Svg, {
  ClipPath,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Stop,
} from 'react-native-svg';
import { dp } from '@/theme/density';

/** An object's colours: the lit face's highlight and base, and the deeper side. */
export type Object3DTone = { readonly light: string; readonly base: string; readonly deep: string };

export type Object3DProps = {
  /** The object's silhouette on a 24 grid, filled or stroked. */
  readonly shape: string;
  /** Set for a line-built object (an arrow, a ring): the stroke width of its body. */
  readonly strokeWidth?: number;
  readonly tone: Object3DTone;
  /** Details drawn on the face (white marks, ring tabs). `face` is the face gradient's url. */
  readonly details?: (face: string) => ReactNode;
  /** A second face plane in the deep colour, clipped to the silhouette: a fold or a bevel. */
  readonly facet?: string;
  /** Details that also extrude with the body, such as an arrowhead on a stroked line. */
  readonly extruded?: (paint: string) => ReactNode;
  readonly size?: number;
};

const SIDE = 'translate(0 1.3)';

/**
 * One 3D object icon with no container (perpal-icons, "3D icons"). Built the way 3D icon systems
 * keep a set consistent: one light from the upper left, one soft material, the same depth on every
 * object, and a short soft contact shadow.
 *
 * Layers, back to front: the contact shadow; the side, which is the silhouette in the deep colour
 * dropped 1.3 units; the face, lit from the upper left; a soft specular glow clipped to the face;
 * then the details. Gradients fade to zero opacity, never blur filters, so it renders the same on
 * both platforms. Gradient ids come from `useId`, so any number can share a screen. The object
 * fills its 24 grid edge to edge, so the icon is the full size it is given.
 */
export function Object3D({ details, extruded, facet, shape, size = dp(24), strokeWidth, tone }: Object3DProps) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const face = `url(#${uid}f)`;
  const stroked = strokeWidth !== undefined;
  const body = (paint: string, width: number = strokeWidth ?? 0) =>
    stroked ? (
      <Path d={shape} fill="none" stroke={paint} strokeLinecap="round" strokeLinejoin="round" strokeWidth={width} />
    ) : (
      <Path d={shape} fill={paint} />
    );
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      <Defs>
        {/* In user space: a straight stroke has a zero-width box, where a box gradient paints nothing. */}
        <LinearGradient gradientUnits="userSpaceOnUse" id={`${uid}f`} x1="0" x2="13" y1="0" y2="24">
          <Stop offset={0} stopColor={tone.light} />
          <Stop offset={1} stopColor={tone.base} />
        </LinearGradient>
        <RadialGradient cx="0.3" cy="0.22" id={`${uid}h`} r="0.5">
          <Stop offset={0} stopColor="#FFFFFF" stopOpacity={0.55} />
          <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient cx="0.5" cy="0.5" id={`${uid}s`} r="0.5">
          <Stop offset={0} stopColor="#000000" stopOpacity={0.18} />
          <Stop offset={1} stopColor="#000000" stopOpacity={0} />
        </RadialGradient>
        {stroked ? null : (
          <ClipPath id={`${uid}c`}>
            <Path d={shape} />
          </ClipPath>
        )}
      </Defs>
      <Ellipse cx={12} cy={22.7} fill={`url(#${uid}s)`} rx={8.5} ry={1.2} />
      <G transform={SIDE}>
        {body(tone.deep)}
        {extruded?.(tone.deep)}
      </G>
      {body(face)}
      {extruded?.(face)}
      {stroked ? (
        <G opacity={0.5} transform="translate(-0.35 -0.55)">{body('#FFFFFF', 1.1)}</G>
      ) : (
        <G clipPath={`url(#${uid}c)`}>
          <Ellipse cx={8} cy={5} fill={`url(#${uid}h)`} rx={11} ry={8} />
          {facet === undefined ? null : <Path d={facet} fill={tone.deep} opacity={0.22} />}
        </G>
      )}
      {details?.(face)}
    </Svg>
  );
}
