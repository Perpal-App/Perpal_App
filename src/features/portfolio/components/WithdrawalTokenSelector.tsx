import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { useActionCardLayer, useActionCardStack } from '@/components/ui/ActionCard';
import { PressableScale } from '@/components/ui/PressableScale';
import { StackedCard } from '@/components/ui/StackedCard';
import { shortBalance } from '@/features/portfolio/components/cardForm/amountEntry';
import type { WithdrawalOption } from '@/features/portfolio/components/directWithdrawPanelSupport';
import { TokenLogo } from '@/features/portfolio/components/TokenLogo';
import { TokenPickerRow } from '@/features/portfolio/components/TokenPickerRow';
import type { TokenMetadataMap } from '@/integrations/solana/tokenMetadata';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const CHIP_HEIGHT = dp(40);
/** The logo in the chip: 24 in a 40 pill, 8 in from its edge, so the two circles are concentric. */
const LOGO_SIZE = dp(24);

/**
 * The token chip beside the amount, and the picker it opens: a card centred over the Send card
 * (`StackedCard`), listing each token with its logo, wallet, and balance. Choosing one closes it.
 */
export function WithdrawalTokenSelector({
  disabled,
  metadata,
  onSelect,
  selectedMint,
  symbol,
  tokens,
}: {
  readonly disabled: boolean;
  /** Token identity from the wallet's metadata read: logos come only from here, never bundled. */
  readonly metadata: TokenMetadataMap | null;
  readonly onSelect: (mint: string) => void;
  readonly selectedMint: string;
  readonly symbol: string;
  readonly tokens: readonly WithdrawalOption[];
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const stack = useActionCardStack();
  const logoOf = (token: WithdrawalOption) => metadata?.get(token.asset.mint)?.imageUrl ?? null;
  const selectedToken = tokens.find((token) => token.id === selectedMint);
  const logoUrl = selectedToken === undefined ? null : logoOf(selectedToken);

  useActionCardLayer(
    <StackedCard label="Select token" onClose={close} stack={stack} visible={open}>
      {tokens.map((token) => (
        <TokenPickerRow
          balance={token.baseUnits === null ? null : shortBalance(token.baseUnits, token.asset.decimals)}
          key={token.id}
          logoUrl={logoOf(token)}
          onPress={() => {
            onSelect(token.id);
            close();
          }}
          selected={token.id === selectedMint}
          source={token.balanceLabel ?? null}
          symbol={token.asset.symbol}
        />
      ))}
    </StackedCard>,
  );

  return (
    <View>
      <PressableScale
        accessibilityHint="Chooses which token to send"
        accessibilityLabel={`Token, ${symbol}`}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        hitSlop={4}
        onPress={() => setOpen(true)}
        pressedScale={0.97}
        style={[styles.control, disabled && styles.disabled]}
      >
        <View style={[styles.fill, logoUrl !== null && styles.fillWithLogo]}>
          <TokenLogo size={LOGO_SIZE} url={logoUrl} />
          <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.label}>{symbol}</Text>
          <Svg height={dp(14)} viewBox="0 0 24 24" width={dp(14)}>
            <Path
              d="M6 9.5 12 15.5 18 9.5"
              fill="none"
              stroke={colors.textMuted}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2.2}
            />
          </Svg>
        </View>
      </PressableScale>

    </View>
  );
}

// A white pill on the amount field's grey, matching the field's other chips: flat, no gradient.
const styles = StyleSheet.create({
  // 40 tall with 4 of slop: a 48 target that sits level with the 48 amount line beside it.
  control: {
    height: CHIP_HEIGHT,
    flexShrink: 0,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  disabled: { opacity: 0.4 },
  fill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  fillWithLogo: { gap: spacing.xs, paddingLeft: spacing.xs },
  label: { ...typography.label, color: colors.textPrimary },
});
