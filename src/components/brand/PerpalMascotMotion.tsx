import { Image } from 'expo-image';
import LottieView from 'lottie-react-native';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

// Metro supplies a numeric asset ID to the native player, which resolves the bundle URL.
type LottieSource = ComponentProps<typeof LottieView>['source'];

const clips = {
  blink: {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- bundled dotLottie asset
    animation: require('../../../assets/lotties/Animated_Face_with_Dual_Blink_v2.lottie') as LottieSource,
    still: require('../../../assets/mascot/perpal-cat-face.svg') as number,
    // Both eyes are open again at frame 41. Trim the hold after the second blink.
    endFrame: 43,
  },
  wave: {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- bundled dotLottie asset
    animation: require('../../../assets/lotties/Fast_Waving_Cat_MicroExpressions_v1.lottie') as LottieSource,
    still: require('../../../assets/mascot/perpal-cat-waving.svg') as number,
    // The whole clip as authored, on repeat.
    endFrame: null,
  },
} satisfies Record<string, { animation: LottieSource; still: number; endFrame: number | null }>;

type PerpalMascotMotionProps = {
  variant: keyof typeof clips;
  width: number;
  height: number;
  playing: boolean;
  onFinish?: () => void;
  renderMode?: ComponentProps<typeof LottieView>['renderMode'];
};

export function PerpalMascotMotion({
  variant,
  width,
  height,
  playing,
  onFinish,
  renderMode,
}: PerpalMascotMotionProps) {
  const clip = clips[variant];
  const reduceMotion = useReducedMotion();
  const player = useRef<LottieView>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  const loops = clip.endFrame === null;
  useEffect(() => {
    if (!playing || status !== 'ready' || reduceMotion) return;
    if (clip.endFrame === null) player.current?.play();
    else player.current?.play(0, clip.endFrame);
  }, [clip.endFrame, playing, reduceMotion, status]);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width, height }}
    >
      {reduceMotion || status !== 'ready' ? (
        <Image contentFit="contain" source={clip.still} style={StyleSheet.absoluteFill} />
      ) : null}
      {reduceMotion || status === 'failed' ? null : (
        <LottieView
          ref={player}
          loop={loops}
          onAnimationFailure={() => {
            setStatus('failed');
            onFinish?.();
          }}
          onAnimationFinish={(cancelled) => {
            if (!cancelled) onFinish?.();
          }}
          onAnimationLoaded={() => setStatus('ready')}
          {...(renderMode === undefined ? {} : { renderMode })}
          resizeMode="contain"
          source={clip.animation}
          style={StyleSheet.absoluteFill}
        />
      )}
    </View>
  );
}
