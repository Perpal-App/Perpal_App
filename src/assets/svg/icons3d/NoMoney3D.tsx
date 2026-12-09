import { StyleSheet, View } from 'react-native';
import { Circle, G, Path } from 'react-native-svg';
import { Object3D, type Object3DProps } from '@/assets/svg/icons3d/Object3D';
import { light } from '@/theme/tokens';
import { dp } from '@/theme/density';

type Spec = Omit<Object3DProps, 'size'>;
const WHITE = '#FFFFFF';

/** The red ring of a "not allowed" sign, line-built and extruded like the other line objects. */
const RING: Spec = {
  shape: 'M12 2.4a9.6 9.6 0 1 1 0 19.2a9.6 9.6 0 1 1 0-19.2',
  strokeWidth: 2.6,
  tone: light.object3dRed,
};

/** The sign's slash, bottom left to top right, at the ring's own width. */
const SLASH: Spec = {
  shape: 'M5.2 18.8 18.8 5.2',
  strokeWidth: 2.6,
  tone: light.object3dRed,
};

/**
 * A dollar note in green, as a flat bill reads: a quarter round in each corner and a round seal in the
 * middle in the note's deep step, a white `$` on the seal. Wider than the ring, so its ends sit over it.
 */
const NOTE: Spec = {
  shape: 'M3 7.5h18a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z',
  tone: light.object3dGreen,
  details: () => (
    <G>
      <G fill={light.object3dGreen.deep} opacity={0.5}>
        <Path d="M2 9.5A2 2 0 0 0 4 7.5H3a1 1 0 0 0-1 1Z" />
        <Path d="M20 7.5A2 2 0 0 0 22 9.5V8.5a1 1 0 0 0-1-1Z" />
        <Path d="M22 14.5A2 2 0 0 0 20 16.5h1a1 1 0 0 0 1-1Z" />
        <Path d="M4 16.5A2 2 0 0 0 2 14.5v1a1 1 0 0 0 1 1Z" />
        <Circle cx={12} cy={12} r={3.1} />
      </G>
      <G fill="none" stroke={WHITE} strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.1}>
        <Path d="M13.2 10.7c-.3-.5-.7-.8-1.3-.8-.8 0-1.3.5-1.3 1 0 1.4 2.7.8 2.7 2.2 0 .6-.6 1.1-1.4 1.1-.7 0-1.2-.3-1.4-.9" />
        <Path d="M12 9.1v.7M12 14.2v.7" />
      </G>
    </G>
  ),
};

/**
 * No money: a green dollar note under a red "not allowed" sign, for an empty state with nothing to move.
 *
 * Three 3D objects stacked in one slot, back to front: the ring, the note across it, and the slash over the
 * note, so the slash crosses the bill the way the sign does. Each is lit, sided and shaded like every other
 * object in the set; only the ring, at the back, casts the contact shadow (one object, one shadow).
 */
export function NoMoney3D({ grounded = false, size = dp(28) }: { readonly grounded?: boolean; readonly size?: number }) {
  return (
    <View style={{ width: size, height: size }}>
      <View style={StyleSheet.absoluteFill}>
        <Object3D {...RING} grounded={grounded} size={size} />
      </View>
      <View style={StyleSheet.absoluteFill}>
        <Object3D {...NOTE} grounded size={size} />
      </View>
      <View style={StyleSheet.absoluteFill}>
        <Object3D {...SLASH} grounded size={size} />
      </View>
    </View>
  );
}
