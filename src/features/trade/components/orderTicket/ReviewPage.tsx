import { StyleSheet, Text } from 'react-native';

import { MorphView } from '@/components/motion/MorphView';
import { GoalFundingImpact, GoalWalletImpact } from '@/features/goal-check/public';
import { PreparedOrderSummary } from '@/features/trade/components/orderTicket/PreparedOrderSummary';
import { TicketActionButton } from '@/features/trade/components/orderTicket/TicketActionButton';
import { TicketPageLayout } from '@/features/trade/components/orderTicket/TicketPageLayout';
import { useQuoteExpiry } from '@/features/trade/hooks/useQuoteExpiry';
import type { PhoenixOrderPlan } from '@/integrations/perps/phoenix/phoenixOrder';
import { colors, interfaceType } from '@/theme/tokens';

export function ReviewPage({
  baseAsset,
  plan,
  onBack,
  onConfirmOrder,
  onRefresh,
  refreshing,
  submitting,
}: {
  readonly baseAsset: string;
  readonly plan: PhoenixOrderPlan;
  readonly onBack: () => void;
  readonly onConfirmOrder: () => void;
  readonly onRefresh: () => void;
  /** A refreshed quote is being prepared. */
  readonly refreshing: boolean;
  readonly submitting: boolean;
}) {
  const expired = useQuoteExpiry(plan.expiresAtMs) && !submitting;
  const funding = plan.walletFunding;

  return (
    <TicketPageLayout
      backDisabled={submitting}
      footer={(
        <>
          {expired ? (
            <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.expired}>
              This quote expired. Refresh it to review again.
            </Text>
          ) : null}
          {/* Keyed by what it offers, so a change of action fades the new one up in place rather than
              switching its colour and label under the finger. */}
          <MorphView fadeIn key={expired ? 'expired' : 'live'}>
            <ReviewAction
              plan={plan}
              expired={expired}
              onConfirmOrder={onConfirmOrder}
              onRefresh={onRefresh}
              refreshing={refreshing}
              submitting={submitting}
            />
          </MorphView>
        </>
      )}
      onBack={onBack}
      title="Review order"
    >
      <PreparedOrderSummary baseAsset={baseAsset} plan={plan} />
      {funding === undefined ? <GoalWalletImpact /> : (
        <GoalFundingImpact transferBaseUnits={funding.amountBaseUnits} walletBaseUnits={funding.walletUsdcBaseUnits} />
      )}
    </TicketPageLayout>
  );
}

function ReviewAction(props: {
  readonly plan: PhoenixOrderPlan;
  readonly expired: boolean;
  readonly onConfirmOrder: () => void;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly submitting: boolean;
}) {
  const { plan } = props;
  if (props.expired) {
    return (
      <TicketActionButton
        disabled={props.refreshing}
        label="Refresh quote"
        loading={props.refreshing}
        onPress={props.onRefresh}
        tone="neutral"
      />
    );
  }
  return (
    <TicketActionButton
      label={`Open ${plan.side}`}
      loading={props.submitting}
      onPress={props.onConfirmOrder}
      tone={plan.side === 'long' ? 'positive' : 'negative'}
    />
  );
}

const styles = StyleSheet.create({
  expired: { ...interfaceType.caption, color: colors.textSecondary, textAlign: 'center' },
});
