import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS,
  preparePhoenixDeposit,
  submitPhoenixDeposit,
  type PhoenixDepositPlan,
} from '@/integrations/perps/phoenix/phoenixDeposit';
import { withPhoenixAction } from '@/integrations/perps/phoenix/phoenixTransactions';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { collateralShortfall, creditedDepositAmount } from '@/integrations/perps/tradeCollateralMath';
import {
  readPendingTradeAction,
  removePendingTradeAction,
  writePendingTradeAction,
  type PendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import { readTokenBalance } from '@/integrations/solana/stablecoinSwap';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import type { SubmittedTransactionResult } from '@/integrations/solana/signedLegacyTransaction';

export type TradeFundingRequirement = {
  readonly minimumBaseUnits: bigint;
  readonly usdcAvailableBaseUnits: bigint;
};

export class TradeFundingRequirementError extends Error {
  constructor(readonly requirement: TradeFundingRequirement) {
    super('Available USDC is below the required Phoenix deposit.');
    this.name = 'TradeFundingRequirementError';
  }
}

export type TradeCollateralStep = {
  readonly kind: 'phoenix-deposit';
  readonly provider: 'phoenix';
  readonly plan: PhoenixDepositPlan;
};

export async function preparePhoenixTradeCollateral(input: {
  readonly apiOrigin: string;
  readonly feePayer: string;
  readonly owner: string;
  readonly requiredBaseUnits: bigint;
  readonly rpcUrl: string;
  readonly signal: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly usdcMint: string;
}): Promise<TradeCollateralStep | null> {
  const portfolio = await refreshPhoenixPortfolioSnapshot({
    account: input.owner,
    apiOrigin: input.apiOrigin,
    forceNetwork: true,
    signal: input.signal,
  });
  const shortfall = collateralShortfall(
    input.requiredBaseUnits,
    usdc(portfolio.availableToSpend),
  );
  if (shortfall === 0n) return null;

  const depositAmount = creditedDepositAmount(
    shortfall,
    PHOENIX_MINIMUM_CREDITED_DEPOSIT_BASE_UNITS,
  );
  const privateUsdc = await readTokenBalance({
    mint: input.usdcMint,
    owner: input.owner,
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    signal: input.signal,
  });
  if (!portfolio.initialized || privateUsdc < depositAmount) {
    throw new TradeFundingRequirementError({
      minimumBaseUnits: depositAmount,
      usdcAvailableBaseUnits: privateUsdc,
    });
  }

  return {
    kind: 'phoenix-deposit',
    provider: 'phoenix',
    plan: await preparePhoenixDeposit({
      amountBaseUnits: depositAmount,
      apiOrigin: input.apiOrigin,
      feePayer: input.feePayer,
      mint: input.usdcMint,
      owner: input.owner,
      providerBalanceBeforeBaseUnits: usdc(portfolio.balance),
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      signal: input.signal,
    }),
  };
}

export async function submitTradeCollateralStep(input: {
  readonly owner: string;
  readonly rpcUrl: string;
  readonly signal: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly step: TradeCollateralStep;
  readonly publicSigner: () => Promise<PublicMultiAuthorityLegacySigner>;
}): Promise<SubmittedTransactionResult> {
  return withPhoenixAction(input.owner, async () => {
    if (await readPendingTradeAction(input.owner, input.step.provider) !== null) {
      throw new Error('Your previous Phoenix transaction is still settling.');
    }
    if (Date.now() >= input.step.plan.expiresAtMs) {
      throw new Error('Trade preparation expired. Prepare it again.');
    }
    return submitPhoenixDeposit({
      plan: input.step.plan,
      publicSigner: input.publicSigner,
      rpcUrl: input.rpcUrl,
      signer: input.signer,
      signal: input.signal,
      onSigned: (signature, signedTransactionBase64) => writePendingTradeAction(
        pendingRecord(input.owner, input.step, signature, signedTransactionBase64),
      ),
      onSubmissionRejected: () => removePendingTradeAction(
        input.owner,
        input.step.provider,
      ),
    });
  });
}

export function tradeCollateralStepCanSubmit(step: TradeCollateralStep): boolean {
  return step.plan.simulation === 'passed';
}

function pendingRecord(
  owner: string,
  step: TradeCollateralStep,
  signature: string,
  signedTransactionBase64: string,
): PendingTradeAction {
  return {
    amountBaseUnits: step.plan.amountBaseUnits.toString(),
    expiresAtMs: step.plan.expiresAtMs,
    idempotencyKey: step.plan.idempotencyKey,
    kind: 'collateral',
    owner,
    provider: step.provider,
    providerBalanceBeforeBaseUnits: step.plan.providerBalanceBeforeBaseUnits.toString(),
    expectedProviderCreditBaseUnits: step.plan.amountBaseUnits.toString(),
    signature,
    signedTransactionBase64,
    updatedAtMs: Date.now(),
    version: 1,
  };
}

function usdc(value: string): bigint {
  if (!/^\d+(?:\.\d{1,6})?$/u.test(value)) {
    throw new Error('Phoenix balance is invalid.');
  }
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(`${whole}${fraction.padEnd(6, '0')}`);
}
