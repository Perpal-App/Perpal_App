import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';
import { dp } from '@/theme/density';

/**
 * One line of text that shrinks a little, never more than `minScale`, to fit the width it is given, and
 * ends in an ellipsis only if it still does not fit at that size.
 *
 * This replaces `adjustsFontSizeToFit`. Under the New Architecture that prop ignores `minimumFontScale`
 * on both platforms and shrinks the text all the way to its hard-coded floor (react-native#50248), which
 * is how a price alert's title ended up unreadably small. Here the fit is computed: the text's natural
 * width is measured once off screen, the box's width from its own layout, and the size follows from the
 * two. The line height is kept, so the line never changes height when the text shrinks.
 *
 * The box takes the width its parent gives it (it stretches in a column). In a row, give it room with
 * `containerStyle={{ flex: 1 }}` (or a `flexShrink` share) so its width does not depend on the text.
 */
export function FitText({
  children,
  containerStyle,
  minScale = 0.8,
  style,
  ...props
}: Omit<TextProps, 'numberOfLines' | 'adjustsFontSizeToFit' | 'minimumFontScale'> & {
  readonly children: ReactNode;
  readonly containerStyle?: StyleProp<ViewStyle>;
  readonly minScale?: number;
  readonly style?: StyleProp<TextStyle>;
}) {
  const [box, setBox] = useState(0);
  const [natural, setNatural] = useState(0);
  const fontSize = StyleSheet.flatten(style)?.fontSize;
  const scale = box > 0 && natural > box ? Math.max(minScale, box / natural) : 1;
  return (
    <View
      onLayout={(event) => {
        const next = Math.floor(event.nativeEvent.layout.width);
        if (next !== box) setBox(next);
      }}
      style={[styles.box, containerStyle]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none" style={styles.measure}>
        <Text
          {...props}
          accessible={false}
          numberOfLines={1}
          onLayout={(event) => {
            const next = Math.ceil(event.nativeEvent.layout.width);
            if (next !== natural) setNatural(next);
          }}
          style={[style, styles.natural]}
        >
          {children}
        </Text>
      </View>
      <Text
        {...props}
        numberOfLines={1}
        style={[style, scale < 1 && typeof fontSize === 'number' ? { fontSize: fontSize * scale } : null]}
      >
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'stretch', minWidth: 0 },
  // Far wider than any line, so the text measures at its own width; invisible and untouchable.
  measure: { position: 'absolute', top: 0, left: 0, width: dp(4000), flexDirection: 'row', opacity: 0 },
  // Whatever the text's own style says about flex or width, the measure is its natural width.
  natural: { flex: undefined, flexGrow: 0, flexShrink: 0, flexBasis: 'auto', width: undefined, maxWidth: undefined, alignSelf: 'flex-start' },
});
